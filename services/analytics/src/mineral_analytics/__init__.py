"""Deterministic analytics engine.

Every function here is pure: same inputs, same output, forever. Results are
persisted with ``ENGINE_VERSION`` so a stored number can always be recomputed
(rule 3). Bump the version whenever a formula changes, or whenever the set
of methods does: 0.3.0 added the concentration indices of report J.11, and
0.4.0 reports DCF equity value only across a net debt bridge. 0.5.0 reports the
ratios that mean something and names the ones that do not, counts minority
interest in enterprise value, and bounds what it will compute. 0.6.0 adds
``value_check``, which sets a valuation against what the market pays. 0.7.0 has it
also average the free cash flow of the years up to the one a valuation starts from.
"""

ENGINE_VERSION = "0.7.0"

__all__ = ["ENGINE_VERSION"]
