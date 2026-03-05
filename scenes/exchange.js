const { Scenes } = require('telegraf');
const axios = require('axios');
const keyboards = require('../keyboards');

const createExchangeScene = (bot) => {
  const exchangeScene = new Scenes.BaseScene('exchange');
  
  // Exchange rate data cache
  let exchangeRates = null;
  let lastUpdated = null;
  
  // Helper function to fetch exchange rates
  const fetchExchangeRates = async () => {
    try {
      const response = await axios.get('https://data.mef.gov.kh/api/v1/realtime-api/exchange-rate');
      if (response.data && Array.isArray(response.data)) {
        exchangeRates = response.data;
        lastUpdated = new Date();
        return exchangeRates;
      }
      throw new Error('Invalid exchange rate data');
    } catch (error) {
      console.error('Error fetching exchange rates:', error);
      throw error;
    }
  };

  // Enter exchange scene
  exchangeScene.enter(async (ctx) => {
    await ctx.reply('💱 Exchange Rates', keyboards.getExchangeMenu());
  });

  // Handle currency selections
  const handleCurrency = async (ctx, currencyCode) => {
    try {
      // Show typing action
      await ctx.telegram.sendChatAction(ctx.chat.id, 'typing');
      
      // Fetch exchange rates if not cached or older than 5 minutes
      const now = new Date();
      if (!exchangeRates || !lastUpdated || (now - lastUpdated) > 300000) {
        await fetchExchangeRates();
      }
      
      // Find the requested currency
      const currency = exchangeRates.find(rate => rate.currency === currencyCode);
      
      if (!currency) {
        return ctx.reply(`❌ No exchange rate available for ${currencyCode}`);
      }
      
      // Format the response
      const message = `💱 *${currency.currency} to KHR*\n\n` +
        `Buy: *${currency.buy}* KHR\n` +
        `Sell: *${currency.sell}* KHR\n` +
        `Transfer: *${currency.transfer}* KHR\n\n` +
        `_Last updated: ${lastUpdated.toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}_`;
      
      // Send the response with inline keyboard
      await ctx.replyWithMarkdown(message, {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔄 Refresh', callback_data: `refresh_${currency.currency}` }],
            [{ text: '📈 View Chart', callback_data: `chart_${currency.currency}` }],
            [{ text: '📅 Historical Data', callback_data: `history_${currency.currency}` }]
          ]
        }
      });
      
    } catch (error) {
      console.error('Exchange rate error:', error);
      await ctx.reply('❌ Unable to fetch exchange rates. Please try again later.');
    }
  };
  
  // Currency handlers
  exchangeScene.hears('💵 USD', (ctx) => handleCurrency(ctx, 'USD'));
  exchangeScene.hears('💶 EUR', (ctx) => handleCurrency(ctx, 'EUR'));
  exchangeScene.hears('🇹🇭 THB', (ctx) => handleCurrency(ctx, 'THB'));
  exchangeScene.hears('🇻🇳 VND', (ctx) => handleCurrency(ctx, 'VND'));
  exchangeScene.hears('🇸🇬 SGD', (ctx) => handleCurrency(ctx, 'SGD'));
  
  // Handle back button
  exchangeScene.hears('🔙 Back', async (ctx) => {
    await ctx.scene.leave();
    await ctx.reply('Returning to main menu...', keyboards.getMainMenu());
  });
  
  // Handle any other text
  exchangeScene.on('text', async (ctx) => {
    await ctx.reply('Please use the buttons to select a currency.', keyboards.getExchangeMenu());
  });
  
  return exchangeScene;
};

module.exports = { createExchangeScene };
