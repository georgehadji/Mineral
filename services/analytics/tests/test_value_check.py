"""A valuation set against the price of the same business."""

import pytest

from mineral_analytics.ratios import CalculationError
from mineral_analytics.registry import calculate

VALUATION = {"base_cash_flow": 100.0, "growth_rates": [0.10, 0.10], "discount_rate": 0.10, "terminal_growth": 0.02}
CASES = {"value_low": 1000.0, "value_high": 2000.0}
MARKET = {"price_per_share": 7.0, "shares_outstanding": 100.0, "total_debt": 200.0, "cash_and_equivalents": 100.0}


def run(**inputs):
    result = calculate("value_check", {**VALUATION, **inputs})
    return {output.code: output.value for output in result.outputs}, dict(result.not_meaningful)


def test_without_a_price_it_reports_only_how_much_lies_beyond_the_projection():
    # 100 a year in today's money for two years, and 1275 after them.
    values, _ = run(**CASES)
    assert values == {"later_years_share": pytest.approx(1275 / 1475)}


def test_price_is_compared_as_a_whole_business_with_every_case():
    values, _ = run(**CASES, **MARKET)
    assert values["market_cap"] == 700
    assert values["market_enterprise_value"] == 800
    assert values["price_to_value_low"] == pytest.approx(0.8)
    assert values["price_to_value_middle"] == pytest.approx(800 / 1475)
    assert values["price_to_value_high"] == pytest.approx(0.4)
    assert values["margin_of_safety"] == pytest.approx(0.2)


def test_a_price_equal_to_the_estimate_takes_the_same_growth_for_granted():
    values, _ = run(**{**MARKET, "price_per_share": 13.75})
    assert values["price_to_value_middle"] == pytest.approx(1)
    assert values["implied_growth_rate"] == pytest.approx(0.10)


def test_a_price_no_growth_explains_keeps_the_rest_of_the_answer():
    values, missing = run(**CASES, **{**MARKET, "price_per_share": 1e6})
    assert values["price_to_value_high"] > 1
    assert "implied_growth_rate" not in values and "implied_growth_rate" in missing


def test_a_business_priced_below_its_cash_has_no_multiple():
    values, missing = run(**CASES, **{**MARKET, "cash_and_equivalents": 5000.0})
    assert values["market_enterprise_value"] < 0
    assert "price_to_value_low" not in values and "price_to_value" in missing


def test_minority_interest_is_part_of_the_price():
    assert run(**MARKET, minority_interest=50.0)[0]["market_enterprise_value"] == 850


def test_part_of_a_market_value_is_refused():
    with pytest.raises(CalculationError, match="total_debt"):
        run(price_per_share=7.0, shares_outstanding=100.0, cash_and_equivalents=1.0)


def test_past_years_are_averaged_after_building_costs():
    result = calculate(
        "value_check",
        {**VALUATION, "yearly_operating_cash_flow": [50, 120], "yearly_capital_expenditure": [200, 20], "year_ends": ["a", "b"]},
    )
    assert {o.code: o.value for o in result.outputs}["average_free_cash_flow"] == -25
    assert result.detail["yearly_free_cash_flow"] == [-150, 100]


@pytest.mark.parametrize("came, spent", [([1.0], [1.0]), ([1.0, 2.0], [1.0]), ([1.0, 2.0], None)])
def test_past_years_that_do_not_pair_up_are_refused(came, spent):
    given = {"yearly_operating_cash_flow": came} | ({} if spent is None else {"yearly_capital_expenditure": spent})
    with pytest.raises(CalculationError, match="past years"):
        run(**given)
