const { Scenes } = require('telegraf');
const axios = require('axios');
const keyboards = require('../keyboards');

const createAqiScene = (bot) => {
  const aqiScene = new Scenes.BaseScene('aqi');

  // Helper function to get AQI category
  const getAqiCategory = (aqi) => {
    if (aqi <= 50) return { level: 'Good', emoji: '😊', color: 'green' };
    if (aqi <= 100) return { level: 'Moderate', emoji: '😐', color: 'yellow' };
    if (aqi <= 150) return { level: 'Unhealthy for Sensitive Groups', emoji: '😷', color: 'orange' };
    if (aqi <= 200) return { level: 'Unhealthy', emoji: '😷', color: 'red' };
    if (aqi <= 300) return { level: 'Very Unhealthy', emoji: '😨', color: 'purple' };
    return { level: 'Hazardous', emoji: '☠️', color: 'maroon' };
  };

  // Enter AQI scene
  aqiScene.enter(async (ctx) => {
    await ctx.reply('🌬️ Air Quality Information', keyboards.getAirQualityMenu());
  });

  // Handle current AQI
  aqiScene.hears('🌬️ Current AQI', async (ctx) => {
    try {
      // Show typing action
      await ctx.telegram.sendChatAction(ctx.chat.id, 'typing');
      
      // Fetch AQI data from MEF API
      const response = await axios.get('https://data.mef.gov.kh/api/v1/realtime-api/aqi');
      const aqiData = response.data;
      
      if (!aqiData || !Array.isArray(aqiData) || aqiData.length === 0) {
        throw new Error('No AQI data available');
      }
      
      // Sort by AQI (worst first)
      const sortedData = [...aqiData].sort((a, b) => (b.aqi || 0) - (a.aqi || 0));
      
      // Format and send AQI data
      let message = '🌬️ *Current Air Quality in Cambodia*\n\n';
      
      // Show top 5 locations with worst AQI
      sortedData.slice(0, 5).forEach((location, index) => {
        const category = getAqiCategory(location.aqi || 0);
        message += `*${index + 1}. ${location.name || 'Unknown Location'}*\n`;
        message += `   ${category.emoji} AQI: *${location.aqi || 'N/A'}* (${category.level})\n`;
        message += `   🌡️ Temp: ${location.temp_c || 'N/A'}°C | 💧 Hum: ${location.humidity || 'N/A'}%\n\n`;
      });
      
      message += `\n_Last updated: ${new Date().toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}_`;
      
      await ctx.replyWithMarkdown(message, {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔄 Refresh', callback_data: 'refresh_aqi' }],
            [{ text: '📍 View on Map', callback_data: 'view_aqi_map' }],
            [{ text: '📊 View All Locations', callback_data: 'view_all_aqi' }]
          ]
        }
      });
      
    } catch (error) {
      console.error('AQI error:', error);
      await ctx.reply('❌ Unable to fetch AQI data. Please try again later.');
    }
  });
  
  // Handle AQI map
  aqiScene.hears('📊 AQI Map', async (ctx) => {
    try {
      // In a real implementation, you would generate or fetch an AQI map image
      await ctx.replyWithPhoto(
        { url: 'https://example.com/aqi-map.jpg' },
        { 
          caption: '📍 *AQI Map of Cambodia*\n\nThis map shows the current air quality index across different locations.',
          parse_mode: 'Markdown'
        }
      );
    } catch (error) {
      console.error('AQI map error:', error);
      await ctx.reply('❌ Unable to load AQI map. Please try again later.');
    }
  });
  
  // Handle search by city
  aqiScene.hears('🏙️ By City', async (ctx) => {
    await ctx.reply('Please enter the name of the city to check AQI:');
    // In a real implementation, you would wait for the user's input and then fetch AQI for that city
  });
  
  // Handle back button
  aqiScene.hears('🔙 Back', async (ctx) => {
    await ctx.scene.leave();
    await ctx.reply('Returning to main menu...', keyboards.getMainMenu());
  });
  
  // Handle any other text
  aqiScene.on('text', async (ctx) => {
    await ctx.reply('Please use the buttons to navigate the AQI menu.', keyboards.getAirQualityMenu());
  });
  
  return aqiScene;
};

module.exports = { createAqiScene };
