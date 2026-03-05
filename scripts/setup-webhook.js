const { WebhookMEFBot } = require('./bot-class');
require('dotenv').config();

async function setupWebhook() {
  const bot = new WebhookMEFBot();
  
  // Get webhook URL from environment or prompt user
  const webhookUrl = process.env.WEBHOOK_URL;
  
  if (!webhookUrl) {
    console.error('❌ WEBHOOK_URL environment variable is required');
    console.log('Set it to your Vercel deployment URL + /webhook');
    console.log('Example: https://your-app.vercel.app/webhook');
    process.exit(1);
  }

  console.log(`🔧 Setting up webhook: ${webhookUrl}`);
  
  try {
    const success = await bot.setupWebhook(webhookUrl);
    
    if (success) {
      console.log('✅ Webhook setup successful!');
      console.log('🤖 Your bot is now ready for 24/7 operation on Vercel');
      
      // Update bot commands
      await bot.updateBotCommands();
      console.log('✅ Bot commands updated');
      
    } else {
      console.log('❌ Webhook setup failed');
      process.exit(1);
    }
  } catch (error) {
    console.error('❌ Error setting up webhook:', error.message);
    process.exit(1);
  }
}

setupWebhook();