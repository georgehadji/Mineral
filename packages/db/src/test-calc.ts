/** Stands in for POST /calc/value_check in the suites that stub the engine. */
export function valueCheckReply(inputs: Record<string, unknown>, currency: string) {
  const from = ['base_cash_flow'];
  const history = ['yearly_operating_cash_flow', 'yearly_capital_expenditure'];
  const [came, spent] = history.map((key) => inputs[key] as number[] | undefined);
  const yearly = came && spent && came.map((value, i) => value - spent[i]!);
  const priced = 'price_per_share' in inputs;
  return {
    method: 'value_check',
    engine: 'dcf',
    engine_version: '1.0.0',
    currency,
    inputs,
    outputs: [
      { code: 'later_years_share', name: 'Later years', value: 0.7, unit: 'ratio', inputs: from },
      ...(yearly
        ? [
            {
              code: 'average_free_cash_flow',
              name: 'Average',
              value: yearly.reduce((sum, value) => sum + value, 0) / yearly.length,
              unit: currency,
              inputs: history,
            },
          ]
        : []),
      ...(priced
        ? [
            {
              code: 'market_enterprise_value',
              name: 'Market value',
              value:
                Number(inputs.price_per_share) * Number(inputs.shares_outstanding) +
                Number(inputs.total_debt) -
                Number(inputs.cash_and_equivalents),
              unit: currency,
              inputs: ['price_per_share', 'shares_outstanding', 'total_debt', 'cash_and_equivalents'],
            },
          ]
        : []),
    ],
    detail: yearly ? { yearly_free_cash_flow: yearly } : {},
  };
}
