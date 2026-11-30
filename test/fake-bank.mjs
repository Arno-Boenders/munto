// Stands in for Enable Banking in a child process (`node --import`): every request gets the answer in
// FAKE_BANK ("<status> <body>"), so nothing goes over the network.
const [status, ...body] = process.env.FAKE_BANK.split(' ');
globalThis.fetch = async () => new Response(body.join(' '), { status: Number(status) });
