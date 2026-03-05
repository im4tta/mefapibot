const { WebhookDataPortalBot } = require('../bot-class');

let botInstance = null;

function getBotInstance() {
  if (!botInstance) {
    botInstance = new WebhookDataPortalBot();
  }
  return botInstance;
}

export default async function handler(req, res) {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Only allow GET and POST
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Simple authentication check
  const authHeader = req.headers.authorization;
  const expectedAuth = process.env.BROADCAST_AUTH_TOKEN;
  
  if (expectedAuth && authHeader !== `Bearer ${expectedAuth}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const bot = getBotInstance();
    
    console.log('🔔 Daily broadcast triggered via API');
    const broadcastResult = await bot.runDailyBroadcast();
    
    return res.status(200).json({ 
      status: 'success', 
      message: 'Daily broadcast completed',
      timestamp: new Date().toISOString(),
      statistics: broadcastResult || {
        message: 'Broadcast completed but no statistics available'
      }
    });
  } catch (error) {
    console.error('Daily broadcast error:', error);
    return res.status(500).json({ 
      error: 'Broadcast failed', 
      message: error.message,
      timestamp: new Date().toISOString()
    });
  }
}