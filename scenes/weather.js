const { Scenes } = require('telegraf');
const keyboards = require('../keyboards');

const createWeatherScene = (bot) => {
  const weatherScene = new Scenes.BaseScene('weather');

  // Enter weather scene
  weatherScene.enter(async (ctx) => {
    await ctx.reply('🌤️ Weather Information', keyboards.getWeatherMenu());
  });

  // Handle current weather
  weatherScene.hears('🌤️ Current Weather', async (ctx) => {
    try {
      // Show typing action
      await ctx.telegram.sendChatAction(ctx.chat.id, 'typing');
      
      // Fetch weather data from MEF API
      const response = await axios.get('https://data.mef.gov.kh/api/v1/realtime-api/weather');
      const weatherData = response.data;
      
      if (!weatherData || !Array.isArray(weatherData) || weatherData.length === 0) {
        throw new Error('No weather data available');
      }
      
      // Format and send weather data
      let message = '☀️ *Current Weather in Cambodia*\n\n';
      
      // Show top 5 locations
      weatherData.slice(0, 5).forEach((location, index) => {
        message += `*${index + 1}. ${location.name || 'Unknown Location'}*\n`;
        message += `   🌡️ ${location.temp_c}°C (Feels like ${location.feelslike_c}°C)\n`;
        message += `   💨 Wind: ${location.wind_kph} km/h, ${location.wind_dir}\n`;
        message += `   💧 Humidity: ${location.humidity}%\n`;
        message += `   🌡️ Pressure: ${location.pressure_mb} mb\n\n`;
      });
      
      message += `\n_Last updated: ${new Date().toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}_`;
      
      await ctx.replyWithMarkdown(message, {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔄 Refresh', callback_data: 'refresh_weather' }],
            [{ text: '🌡️ View All Locations', callback_data: 'view_all_weather' }]
          ]
        }
      });
      
    } catch (error) {
      console.error('Weather error:', error);
      await ctx.reply('❌ Unable to fetch weather data. Please try again later.');
    }
  });
  
  // Handle temperature menu
  weatherScene.hears('🌡️ Temperature', async (ctx) => {
    await ctx.reply('🌡️ Temperature information will be shown here.');
  });
  
  // Handle wind menu
  weatherScene.hears('💨 Wind', async (ctx) => {
    await ctx.reply('💨 Wind information will be shown here.');
  });
  
  // Handle precipitation menu
  weatherScene.hears('🌧️ Precipitation', async (ctx) => {
    await ctx.reply('🌧️ Precipitation information will be shown here.');
  });
  
  // Handle back button
  weatherScene.hears('🔙 Back', async (ctx) => {
    await ctx.scene.leave();
    await ctx.reply('Returning to main menu...', keyboards.getMainMenu());
  });
  
  // Handle any other text
  weatherScene.on('text', async (ctx) => {
    await ctx.reply('Please use the buttons to navigate the weather menu.', keyboards.getWeatherMenu());
  });
  
  return weatherScene;
};

module.exports = { createWeatherScene };
