// Stands in for Enable Banking in a child process (`node --import`): every request gets the answer in
// FAKE_BANK ("<status> <body>"), so nothing goes over the network. With FAKE_BANK_TRANSACTIONS (a JSON list)
// instead, a sync gets those transactions, and no balances.
const [status, ...body] = (process.env.FAKE_BANK ?? '').split(' ');
const transactions = process.env.FAKE_BANK_TRANSACTIONS;
globalThis.fetch = async (url) => (transactions
  ? Response.json(String(url).includes('/transactions') ? { transactions: JSON.parse(transactions) } : { balances: [] })
  : new Response(body.join(' '), { status: Number(status) }));
