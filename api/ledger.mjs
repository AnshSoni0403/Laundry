export default async function ledger(req, res) {
  if (!process.env.MONGODB_URI?.trim()) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'database_not_configured' }));
    return;
  }

  const { default: handleRequest } = await import('../server.js');
  await handleRequest(req, res);
}
