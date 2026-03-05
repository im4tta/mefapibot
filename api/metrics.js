export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const uptime = process.uptime();
  const memoryUsage = process.memoryUsage();
  const memoryMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);

  const metrics = [
    `bot_health 1`,
    `uptime_seconds ${Math.floor(uptime)}`,
    `memory_usage_mb ${memoryMB}`,
    `timestamp ${Date.now()}`
  ].join('\n');

  res.setHeader('Content-Type', 'text/plain');
  return res.status(200).send(metrics);
}