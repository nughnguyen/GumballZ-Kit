import { area, number, text } from './common.js';

function payoff({ debts, budget }) {
  const accounts = debts
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const [name, balance, apr, minimum, extra] = line.split(',').map((s) => s.trim());
      if (
        !name ||
        !balance ||
        !apr ||
        !minimum ||
        extra !== undefined ||
        ![balance, apr, minimum].every((x) => Number.isFinite(+x) && +x >= 0 && +x <= 1e9) ||
        +balance < 0.01 ||
        +apr > 1000
      )
        throw new Error('Enter name, positive balance, annual rate (%) and minimum per line.');
      return { name, balance: Math.round(balance * 100), rate: apr / 1200, minimum: Math.round(minimum * 100) };
    });
  const monthly = Math.round(budget * 100);
  if (
    !monthly ||
    accounts.length > 100 ||
    monthly < accounts.reduce((s, a) => s + Math.min(a.minimum, a.balance), 0)
  )
    throw new Error('Use up to 100 debts and a monthly budget covering their minimums.');
  function simulate(strategy) {
    const active = accounts.map((a) => ({ ...a }));
    const paid = [],
      schedule = ['month,interest,payment,remaining'];
    let interest = 0;
    for (let month = 1; month <= 1200; month++) {
      let cash = monthly,
        charges = 0;
      function pay(account, limit) {
        const amount = Math.min(account.balance, cash, limit);
        account.balance -= amount;
        cash -= amount;
        if (!account.balance && !account.closed) {
          account.closed = true;
          paid.push(account.name + ' — month ' + month);
        }
      }
      for (const a of active) {
        const charge = Math.round(a.balance * a.rate);
        charges += charge;
        a.balance += charge;
        if (!Number.isSafeInteger(a.balance)) throw new Error('Balance growing too large. Increase the budget.');
        pay(a, a.minimum);
      }
      interest += charges;
      active.sort((a, b) => (strategy === 'Avalanche' ? b.rate - a.rate : a.balance - b.balance));
      for (const a of active) pay(a, cash);
      const remaining = active.reduce((s, a) => s + a.balance, 0);
      schedule.push([month, charges / 100, (monthly - cash) / 100, remaining / 100].join(','));
      if (!remaining)
        return {
          text:
            strategy +
            ' — ' +
            month +
            ' months — interest ' +
            (interest / 100).toFixed(2) +
            '\n' +
            paid.join('\n'),
          name: strategy + '.csv',
          blob: new Blob([schedule.join('\n')], { type: 'text/csv' }),
        };
    }
    return { text: strategy + ' exceeds 100 years. Increase the monthly budget.' };
  }
  return [
    { text: 'Estimate using fixed minimums and monthly interest before payment. No fees or new borrowing.' },
    simulate('Snowball'),
    simulate('Avalanche'),
  ];
}

const day = 86400000;
function toDay(value) {
  const time = Date.parse(value + 'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value)
    throw new Error('Enter valid dates as YYYY-MM-DD.');
  return time / day;
}
const date = (n) => new Date(n * day).toISOString().slice(0, 10);
function stays({ visits, asof }) {
  const end = toDay(asof);
  const days = new Set();
  for (const line of visits.trim().split(/\r?\n/)) {
    const [a, b, ...rest] = line.split(',').map((s) => s.trim());
    const start = toDay(a),
      stop = toDay(b);
    if (rest.length || start > stop || stop - start > 3660 || days.size > 50000)
      throw new Error('Use arrival,departure in order. Limit each visit to 10 years.');
    for (let i = start; i <= stop; i++) days.add(i);
  }
  const sorted = [...days].sort((a, b) => a - b);
  const violation = sorted.find((d, i) => i >= 90 && d - sorted[i - 90] < 180);
  let used = sorted.filter((d) => d > end - 180 && d <= end).length;
  const summary =
    date(end - 179) + ' through ' + asof + ': ' + used + ' days used, ' + Math.max(0, 90 - used) + ' remaining.';
  let possible = 0;
  while (used <= 90 && possible < 180) {
    if (days.has(end - 179 + possible)) used--;
    if (++used > 90) break;
    possible++;
  }
  return (
    summary +
    '\nConsecutive days available starting the next day: ' +
    possible +
    '\n' +
    (violation == null
      ? 'All entered visits fit the rolling limit.'
      : 'First day over the limit: ' + date(violation)) +
    '\nPlanning estimate only. Check visa validity and exemptions separately.'
  );
}
export const planning = {
  'debt-payoff-planner': {
    fields: [
      area('debts', 'Name, balance, APR (%), monthly minimum per line', 'Card,2500,21,65\nLoan,1200,8,50'),
      number('budget', 'Monthly budget including minimums', 300, 0.01, 1e9, 0.01),
    ],
    run: payoff,
  },
  'visa-days-counter': {
    fields: [
      area(
        'visits',
        'Arrival,departure per line (YYYY-MM-DD, inclusive)',
        '2026-01-01,2026-01-30\n2026-03-01,2026-03-20',
      ),
      text('asof', 'Count through (YYYY-MM-DD)', '2026-03-20'),
    ],
    run: stays,
  },
};
