const { Scenes } = require('telegraf');
const axios = require('axios');
const keyboards = require('../keyboards');

const createEconomicScene = (bot) => {
  const economicScene = new Scenes.BaseScene('economic');
  
  // Economic data cache
  let economicData = {
    gdp: null,
    inflation: null,
    exchange: null,
    lastUpdated: null
  };
  
  // Helper function to fetch economic data
  const fetchEconomicData = async (type = 'all') => {
    try {
      // In a real implementation, you would fetch data from the MEF API
      // This is a mock implementation
      const now = new Date();
      
      if (type === 'all' || type === 'gdp') {
        economicData.gdp = {
          value: '7.1%',
          period: 'Q3 2025',
          change: '+0.3%',
          direction: 'up',
          lastUpdated: now
        };
      }
      
      if (type === 'all' || type === 'inflation') {
        economicData.inflation = {
          value: '2.8%',
          period: 'October 2025',
          change: '-0.1%',
          direction: 'down',
          lastUpdated: now
        };
      }
      
      if (type === 'all' || type === 'exchange') {
        economicData.exchange = {
          usd: 4100,
          eur: 4500,
          thb: 120,
          vnd: 0.018,
          lastUpdated: now
        };
      }
      
      economicData.lastUpdated = now;
      return economicData;
      
    } catch (error) {
      console.error('Error fetching economic data:', error);
      throw error;
    }
  };

  // Enter economic scene
  economicScene.enter(async (ctx) => {
    await ctx.reply('📊 Economic Data', keyboards.getEconomicMenu());
  });

  // Handle GDP data
  economicScene.hears('📈 GDP', async (ctx) => {
    try {
      // Show typing action
      await ctx.telegram.sendChatAction(ctx.chat.id, 'typing');
      
      // Fetch GDP data if not cached or older than 1 hour
      const now = new Date();
      if (!economicData.gdp || !economicData.lastUpdated || (now - economicData.lastUpdated) > 3600000) {
        await fetchEconomicData('gdp');
      }
      
      const gdp = economicData.gdp;
      const changeEmoji = gdp.direction === 'up' ? '📈' : '📉';
      
      // Format the response
      const message = `🏦 *GDP Growth Rate*\n\n` +
        `Value: *${gdp.value}* (${gdp.period})\n` +
        `Change: ${changeEmoji} ${gdp.change} from previous period\n\n` +
        `_Last updated: ${gdp.lastUpdated.toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}_`;
      
      // Send the response with inline keyboard
      await ctx.replyWithMarkdown(message, {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔄 Refresh', callback_data: 'refresh_gdp' }],
            [{ text: '📊 View Chart', callback_data: 'chart_gdp' }],
            [{ text: '📅 Historical Data', callback_data: 'history_gdp' }]
          ]
        }
      });
      
    } catch (error) {
      console.error('GDP data error:', error);
      await ctx.reply('❌ Unable to fetch GDP data. Please try again later.');
    }
  });
  
  // Handle inflation data
  economicScene.hears('📉 Inflation', async (ctx) => {
    try {
      // Show typing action
      await ctx.telegram.sendChatAction(ctx.chat.id, 'typing');
      
      // Fetch inflation data if not cached or older than 1 hour
      const now = new Date();
      if (!economicData.inflation || !economicData.lastUpdated || (now - economicData.lastUpdated) > 3600000) {
        await fetchEconomicData('inflation');
      }
      
      const inflation = economicData.inflation;
      const changeEmoji = inflation.direction === 'up' ? '📈' : '📉';
      
      // Format the response
      const message = `💹 *Inflation Rate*\n\n` +
        `Value: *${inflation.value}* (${inflation.period})\n` +
        `Change: ${changeEmoji} ${inflation.change} from previous period\n\n` +
        `_Last updated: ${inflation.lastUpdated.toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}_`;
      
      // Send the response with inline keyboard
      await ctx.replyWithMarkdown(message, {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔄 Refresh', callback_data: 'refresh_inflation' }],
            [{ text: '📊 View Chart', callback_data: 'chart_inflation' }],
            [{ text: '📅 Historical Data', callback_data: 'history_inflation' }]
          ]
        }
      });
      
    } catch (error) {
      console.error('Inflation data error:', error);
      await ctx.reply('❌ Unable to fetch inflation data. Please try again later.');
    }
  });
  
  // Handle exchange rate data
  economicScene.hears('💹 Exchange Rate', async (ctx) => {
    try {
      // Show typing action
      await ctx.telegram.sendChatAction(ctx.chat.id, 'typing');
      
      // Fetch exchange rate data if not cached or older than 1 hour
      const now = new Date();
      if (!economicData.exchange || !economicData.lastUpdated || (now - economicData.lastUpdated) > 3600000) {
        await fetchEconomicData('exchange');
      }
      
      const exchange = economicData.exchange;
      
      // Format the response
      const message = `💱 *Exchange Rates (KHR)*\n\n` +
        `USD: *${exchange.usd}* KHR\n` +
        `EUR: *${exchange.eur}* KHR\n` +
        `THB: *${exchange.thb}* KHR\n` +
        `VND: *${exchange.vnd}* KHR\n\n` +
        `_Last updated: ${exchange.lastUpdated.toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}_`;
      
      // Send the response with inline keyboard
      await ctx.replyWithMarkdown(message, {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔄 Refresh', callback_data: 'refresh_exchange' }],
            [{ text: '📊 View Charts', callback_data: 'chart_exchange' }],
            [{ text: '📅 Historical Data', callback_data: 'history_exchange' }]
          ]
        }
      });
      
    } catch (error) {
      console.error('Exchange rate data error:', error);
      await ctx.reply('❌ Unable to fetch exchange rate data. Please try again later.');
    }
  });
  
  // Handle back button
  economicScene.hears('🔙 Back', async (ctx) => {
    await ctx.scene.leave();
    await ctx.reply('Returning to main menu...', keyboards.getMainMenu());
  });
  
  // Handle any other text
  economicScene.on('text', async (ctx) => {
    await ctx.reply('Please use the buttons to navigate the economic data menu.', keyboards.getEconomicMenu());
  });
  
  return economicScene;
};

module.exports = { createEconomicScene };
