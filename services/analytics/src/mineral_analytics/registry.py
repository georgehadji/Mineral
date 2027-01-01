"""The method registry behind ``POST /calc/{method}``.

One place that knows what each method needs, what it returns, and what each
returned number was computed from. That last part is the point: a stored
``CALCULATED`` fact has to name its inputs, or it is a number with a story
instead of a derivation.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from . import concentration, multiples, ratios
from .dcf import dcf, project_cash_flows, reverse_dcf
from .ratios import CalculationError

#: Stand-in for the currency the caller passes; the engine is currency-blind.
CURRENCY = "currency"

#: No projection here is meant to run longer, and the work grows with it.
MAX_YEARS = 50


class UnknownMethod(LookupError):
    """Raised for a method name the registry does not implement."""


@dataclass(frozen=True)
class Output:
    """One calculated number, and the input codes it came from."""

    code: str
    name: str
    value: float
    unit: str
    inputs: tuple[str, ...]


@dataclass(frozen=True)
class CalcResult:
    method: str
    engine: str
    outputs: tuple[Output, ...]
    #: Workings a reviewer would ask for. Stored with the run, never promoted
    #: as facts: they describe the model, not the company.
    detail: dict[str, Any] = field(default_factory=dict)
    #: Outputs asked for by their inputs that have no meaning on these numbers.
    not_meaningful: tuple[tuple[str, str], ...] = ()


#: Outputs, detail, and for a method that can answer in part, what it left out.
Runner = Callable[[Mapping[str, Any]], tuple[Any, ...]]


@dataclass(frozen=True)
class Method:
    engine: str
    required: tuple[str, ...]
    optional: tuple[str, ...]
    run: Runner


def _num(values: Mapping[str, Any], key: str) -> float:
    value = values.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise CalculationError(f"{key} must be a number")
    if not math.isfinite(value):
        raise CalculationError(f"{key} must be finite")
    return float(value)


def _rates(values: Mapping[str, Any], key: str) -> Sequence[float]:
    value = values.get(key)
    if not isinstance(value, (list, tuple)) or not value:
        raise CalculationError(f"{key} must be a non-empty list of growth rates")
    for rate in value:
        if isinstance(rate, bool) or not isinstance(rate, (int, float)) or not math.isfinite(rate):
            raise CalculationError(f"{key} must contain only finite numbers")
    if len(value) > MAX_YEARS:
        raise CalculationError(f"{key} covers {len(value)} years; the most is {MAX_YEARS}")
    return [float(rate) for rate in value]


def _count(values: Mapping[str, Any], key: str, most: int) -> int:
    value = _num(values, key)
    if value != int(value) or not 1 <= value <= most:
        raise CalculationError(f"{key} must be a whole number from 1 to {most}")
    return int(value)


# code, label, unit, input codes in the order the function takes them
_RATIO_OUTPUTS: tuple[tuple[str, str, str, tuple[str, ...], Callable[..., float]], ...] = (
    ("gross_margin", "Gross margin", "ratio", ("revenue", "cost_of_revenue"), ratios.gross_margin),
    ("operating_margin", "Operating margin", "ratio", ("revenue", "operating_income"), ratios.operating_margin),
    ("net_margin", "Net margin", "ratio", ("revenue", "net_income"), ratios.net_margin),
    ("return_on_equity", "Return on equity", "ratio", ("net_income", "stockholders_equity"), ratios.return_on_equity),
    ("net_debt", "Net debt", CURRENCY, ("total_debt", "cash_and_equivalents"), ratios.net_debt),
    ("net_debt_to_ebitda", "Net debt to EBITDA", "x", ("total_debt", "cash_and_equivalents", "ebitda"), ratios.net_debt_to_ebitda),
    ("enterprise_value", "Enterprise value", CURRENCY, ("market_cap", "total_debt", "cash_and_equivalents"), ratios.enterprise_value),
    ("free_cash_flow", "Free cash flow", CURRENCY, ("operating_cash_flow", "capital_expenditure"), ratios.free_cash_flow),
    ("fcf_yield", "Free cash flow yield", "ratio", ("operating_cash_flow", "capital_expenditure", "market_cap"), ratios.fcf_yield),
)


#: Inputs a ratio counts when it is given them and does without when it is not.
_RATIO_EXTRAS: dict[str, tuple[str, ...]] = {"enterprise_value": ("minority_interest",)}


def _ratios(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any], list[tuple[str, str]]]:
    """Every ratio these inputs allow. One that means nothing costs only itself."""
    outputs: list[Output] = []
    not_meaningful: list[tuple[str, str]] = []
    for code, name, unit, required, fn in _RATIO_OUTPUTS:
        if not all(key in values for key in required):
            continue
        inputs = required + tuple(key for key in _RATIO_EXTRAS.get(code, ()) if key in values)
        # Read outside the try: an input that is not a number is a bad request.
        numbers = [_num(values, key) for key in inputs]
        try:
            outputs.append(Output(code, name, fn(*numbers), unit, inputs))
        except CalculationError as error:
            not_meaningful.append((code, str(error)))
    if not outputs:
        reasons = "; ".join(f"{code}: {reason}" for code, reason in not_meaningful)
        raise CalculationError(f"no ratio could be computed from these inputs{f' ({reasons})' if reasons else ''}")
    return outputs, {}, not_meaningful


def _dcf(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any]]:
    growth_rates = _rates(values, "growth_rates")
    flows = project_cash_flows(_num(values, "base_cash_flow"), growth_rates)
    net_debt = _num(values, "net_debt") if "net_debt" in values else 0.0
    shares = _num(values, "shares_outstanding") if "shares_outstanding" in values else None
    result = dcf(flows, _num(values, "discount_rate"), _num(values, "terminal_growth"), net_debt, shares)

    sources = ("base_cash_flow", "growth_rates", "discount_rate", "terminal_growth")
    outputs = [
        Output("dcf_enterprise_value", "DCF enterprise value", result.enterprise_value, CURRENCY, sources),
    ]
    # Equity is enterprise value less net debt. Without a net_debt input there
    # is no bridge, and reporting enterprise value under the equity name would
    # hand MP's shareholders its billion dollars of debt as their own value.
    if "net_debt" in values:
        bridged = sources + ("net_debt",)
        outputs.append(Output("dcf_equity_value", "DCF equity value", result.equity_value, CURRENCY, bridged))
        if result.value_per_share is not None:
            outputs.append(
                Output(
                    "dcf_value_per_share",
                    "DCF value per share",
                    result.value_per_share,
                    CURRENCY,
                    bridged + ("shares_outstanding",),
                )
            )
    detail = {
        "projected_cash_flows": list(flows),
        "discounted_cash_flows": list(result.discounted_cash_flows),
        "pv_explicit": result.pv_explicit,
        "terminal_value": result.terminal_value,
        "pv_terminal": result.pv_terminal,
    }
    return outputs, detail


def _reverse_dcf(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any]]:
    years = _count(values, "years", MAX_YEARS)
    growth = reverse_dcf(
        equity_value=_num(values, "equity_value"),
        base_cash_flow=_num(values, "base_cash_flow"),
        years=years,
        discount_rate=_num(values, "discount_rate"),
        terminal_growth=_num(values, "terminal_growth"),
        net_debt=_num(values, "net_debt") if "net_debt" in values else 0.0,
    )
    output = Output(
        "implied_growth_rate",
        "Implied annual growth rate",
        growth,
        "ratio",
        ("equity_value", "base_cash_flow", "years", "discount_rate", "terminal_growth")
        + (("net_debt",) if "net_debt" in values else ()),
    )
    return [output], {"years": years}


def _pe(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any]]:
    outputs: list[Output] = []
    if "earnings_per_share" in values:
        eps = _num(values, "earnings_per_share")
    elif "net_income" in values and "shares_outstanding" in values:
        eps = multiples.earnings_per_share(_num(values, "net_income"), _num(values, "shares_outstanding"))
        outputs.append(
            Output("earnings_per_share", "Earnings per share", eps, CURRENCY, ("net_income", "shares_outstanding"))
        )
    else:
        raise CalculationError("pe needs earnings_per_share, or net_income and shares_outstanding")
    ratio = multiples.price_to_earnings(_num(values, "price_per_share"), eps)
    outputs.append(Output("pe_ratio", "Price to earnings", ratio, "x", ("price_per_share", "earnings_per_share")))
    return outputs, {}


def _ev_ebitda(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any]]:
    inputs = ("enterprise_value", "ebitda")
    value = multiples.ev_to_ebitda(_num(values, inputs[0]), _num(values, inputs[1]))
    return [Output("ev_to_ebitda", "EV to EBITDA", value, "x", inputs)], {}


def _ev_sales(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any]]:
    inputs = ("enterprise_value", "revenue")
    value = multiples.ev_to_sales(_num(values, inputs[0]), _num(values, inputs[1]))
    return [Output("ev_to_sales", "EV to sales", value, "x", inputs)], {}


def _quantities(values: Mapping[str, Any], key: str) -> Sequence[float]:
    value = values.get(key)
    if not isinstance(value, (list, tuple)) or not value:
        raise CalculationError(f"{key} must be a non-empty list of quantities")
    return [float(q) for q in value] if all(
        not isinstance(q, bool) and isinstance(q, (int, float)) for q in value
    ) else _reject(key)


def _reject(key: str) -> Sequence[float]:
    raise CalculationError(f"{key} must contain only numbers")


def _concentration(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any]]:
    """Concentration of one supply-chain stage, from measured quantities.

    The labels are the caller's, carried through into the detail so a stored
    run says who each share belonged to. They take no part in the arithmetic.
    """
    quantities = _quantities(values, "quantities")
    top_n = _count(values, "top_n", len(quantities)) if "top_n" in values else 4
    sources = ("quantities",)

    outputs = [
        Output("hhi", "Herfindahl-Hirschman index", concentration.hhi(quantities), "ratio", sources),
        Output(
            "effective_producers",
            "Effective producers",
            concentration.effective_producers(quantities),
            "count",
            sources,
        ),
        Output("top_share", "Largest single share", concentration.top_share(quantities), "ratio", sources),
        Output(
            f"cr{top_n}",
            f"Combined share of the largest {top_n}",
            concentration.concentration_ratio(quantities, top_n),
            "ratio",
            sources,
        ),
    ]

    labels = values.get("labels")
    detail: dict[str, Any] = {
        "shares": concentration.shares(quantities),
        "producer_count": len(quantities),
        "top_n": top_n,
    }
    if isinstance(labels, (list, tuple)) and len(labels) == len(quantities):
        ranked = sorted(zip(labels, quantities), key=lambda pair: pair[1], reverse=True)
        total = float(sum(quantities))
        detail["by_producer"] = [
            {"label": str(label), "quantity": float(q), "share": float(q) / total} for label, q in ranked
        ]
    return outputs, detail


def _fcf_yield(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any]]:
    flow_inputs = ("operating_cash_flow", "capital_expenditure")
    flow = ratios.free_cash_flow(_num(values, flow_inputs[0]), _num(values, flow_inputs[1]))
    yield_inputs = flow_inputs + ("market_cap",)
    value = ratios.fcf_yield(*(_num(values, key) for key in yield_inputs))
    return [
        Output("free_cash_flow", "Free cash flow", flow, CURRENCY, flow_inputs),
        Output("fcf_yield", "Free cash flow yield", value, "ratio", yield_inputs),
    ], {}


#: The four figures that turn a share price into a price for the whole business.
_MARKET = ("price_per_share", "shares_outstanding", "total_debt", "cash_and_equivalents")
#: One figure a year, oldest first, up to the year the valuation starts from.
_HISTORY = ("yearly_operating_cash_flow", "yearly_capital_expenditure")


def _past_years(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any]]:
    """Free cash flow of each year given and its average: was the base year typical?"""
    if not any(key in values for key in _HISTORY):
        return [], {}
    if not all(key in values for key in _HISTORY):
        raise CalculationError(f"past years need both {' and '.join(_HISTORY)}")
    came, spent = (_rates(values, key) for key in _HISTORY)
    if len(came) != len(spent) or len(came) < 2:
        raise CalculationError("past years need the same two or more years of both figures")
    flows = [ratios.free_cash_flow(one, other) for one, other in zip(came, spent)]
    average = Output(
        "average_free_cash_flow", "Average yearly free cash flow", sum(flows) / len(flows), CURRENCY, _HISTORY
    )
    return [average], {"yearly_free_cash_flow": flows}


def _value_check(values: Mapping[str, Any]) -> tuple[list[Output], dict[str, Any], list[tuple[str, str]]]:
    """A stored valuation, and what the market pays for the same business.

    Three questions about one valuation. How much of it lies beyond the years it
    projects, and whether the year it starts from was typical, which need no
    price; and, given one, how the price compares with
    each case and what growth it takes for granted. Both sides are the whole
    business before debt, so debt is never counted on one side alone.
    """
    flow = _num(values, "base_cash_flow")
    if flow <= 0:
        raise CalculationError("a value check needs a positive base cash flow")
    growth_rates = _rates(values, "growth_rates")
    discount_rate, terminal_growth = _num(values, "discount_rate"), _num(values, "terminal_growth")
    valued = dcf(project_cash_flows(flow, growth_rates), discount_rate, terminal_growth)
    sources = ("base_cash_flow", "growth_rates", "discount_rate", "terminal_growth")
    outputs = [
        Output(
            "later_years_share",
            "Share of the value beyond the projected years",
            valued.pv_terminal / valued.enterprise_value,
            "ratio",
            sources,
        )
    ]
    averaged, detail = _past_years(values)
    outputs += averaged
    given = [key for key in _MARKET if key in values]
    if not given:
        return outputs, detail, []
    if len(given) < len(_MARKET):
        raise CalculationError(f"a market value also needs {', '.join(k for k in _MARKET if k not in values)}")

    price, shares, debt, cash = (_num(values, key) for key in _MARKET)
    if price <= 0 or shares <= 0:
        raise CalculationError("price per share and shares outstanding must be positive")
    minority = _num(values, "minority_interest") if "minority_interest" in values else 0.0
    market_cap = price * shares
    paid = ratios.enterprise_value(market_cap, debt, cash, minority)
    bridge = _MARKET + (("minority_interest",) if "minority_interest" in values else ())
    outputs += [
        Output("market_cap", "Market value of all shares", market_cap, CURRENCY, _MARKET[:2]),
        Output("market_enterprise_value", "Market value of the whole business", paid, CURRENCY, bridge),
    ]
    if paid <= 0:
        return outputs, detail, [("price_to_value", "the market value is no more than the spare cash")]

    estimates = [("middle", valued.enterprise_value, sources)]
    estimates += [(c, _num(values, f"value_{c}"), (f"value_{c}",)) for c in ("low", "high") if f"value_{c}" in values]
    for case, estimate, inputs in estimates:
        if estimate <= 0:
            raise CalculationError(f"the {case} estimate must be positive")
        outputs.append(
            Output(
                f"price_to_value_{case}",
                f"Price against the {case} estimate",
                paid / estimate,
                "x",
                bridge + inputs,
            )
        )
        if case == "low":
            outputs.append(
                Output(
                    "margin_of_safety",
                    "Margin of safety against the low estimate",
                    1 - paid / estimate,
                    "ratio",
                    bridge + inputs,
                )
            )
    try:
        growth = reverse_dcf(paid, flow, len(growth_rates), discount_rate, terminal_growth)
    except CalculationError as error:
        return outputs, detail, [("implied_growth_rate", str(error))]
    outputs.append(
        Output(
            "implied_growth_rate",
            "Implied annual growth rate",
            growth,
            "ratio",
            bridge + sources,
        )
    )
    return outputs, detail, []


_RATIO_INPUTS = tuple(
    dict.fromkeys(key for _, _, _, inputs, _ in _RATIO_OUTPUTS for key in inputs)
) + ("minority_interest",)

METHODS: dict[str, Method] = {
    "ratios": Method("ratios", (), _RATIO_INPUTS, _ratios),
    "dcf": Method(
        "dcf",
        ("base_cash_flow", "growth_rates", "discount_rate", "terminal_growth"),
        ("net_debt", "shares_outstanding"),
        _dcf,
    ),
    "reverse_dcf": Method(
        "dcf",
        ("equity_value", "base_cash_flow", "years", "discount_rate", "terminal_growth"),
        ("net_debt",),
        _reverse_dcf,
    ),
    "pe": Method(
        "multiples",
        ("price_per_share",),
        ("earnings_per_share", "net_income", "shares_outstanding"),
        _pe,
    ),
    "ev_ebitda": Method("multiples", ("enterprise_value", "ebitda"), (), _ev_ebitda),
    "ev_sales": Method("multiples", ("enterprise_value", "revenue"), (), _ev_sales),
    "fcf_yield": Method("ratios", ("operating_cash_flow", "capital_expenditure", "market_cap"), (), _fcf_yield),
    "value_check": Method(
        "dcf",
        ("base_cash_flow", "growth_rates", "discount_rate", "terminal_growth"),
        # Dates and the source are labels: they say what a figure is of, and where it came from.
        _MARKET + _HISTORY + ("year_ends", "minority_interest", "value_low", "value_high", "price_date", "price_source"),
        _value_check,
    ),
    "concentration": Method("concentration", ("quantities",), ("labels", "top_n"), _concentration),
}


def _finite(value: Any) -> bool:
    """Whether every number in a detail block is one JSON can carry."""
    if isinstance(value, float):
        return math.isfinite(value)
    if isinstance(value, Mapping):
        return all(_finite(item) for item in value.values())
    if isinstance(value, (list, tuple)):
        return all(_finite(item) for item in value)
    return True


def calculate(method: str, inputs: Mapping[str, Any], currency: str = "USD") -> CalcResult:
    """Run one method. Unknown inputs are refused, never ignored."""
    spec = METHODS.get(method)
    if spec is None:
        known = ", ".join(sorted(METHODS))
        raise UnknownMethod(f"unknown method {method}; known methods are {known}")

    missing = [key for key in spec.required if key not in inputs]
    if missing:
        raise CalculationError(f"{method} needs {', '.join(missing)}")
    # A silently ignored typo is a wrong number that looks calculated.
    unexpected = [key for key in inputs if key not in spec.required and key not in spec.optional]
    if unexpected:
        raise CalculationError(f"{method} does not take {', '.join(sorted(unexpected))}")

    try:
        outputs, detail, *rest = spec.run(inputs)
    except (OverflowError, ZeroDivisionError) as error:
        raise CalculationError(f"{method} went out of range on these inputs") from error
    if not all(math.isfinite(output.value) for output in outputs) or not _finite(detail):
        raise CalculationError(f"{method} went out of range on these inputs")
    priced = tuple(
        Output(o.code, o.name, o.value, currency if o.unit == CURRENCY else o.unit, o.inputs) for o in outputs
    )
    return CalcResult(
        method=method,
        engine=spec.engine,
        outputs=priced,
        detail=detail,
        not_meaningful=tuple(rest[0]) if rest else (),
    )
