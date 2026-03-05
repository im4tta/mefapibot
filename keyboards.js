const { Markup } = require('telegraf');

// Main menu keyboard
const getMainMenu = () => {
  return Markup.keyboard([
    ['🌤️ Weather', '🌬️ Air Quality'],
    ['☀️ UV Index', '💱 Exchange Rates'],
    ['📈 CSX Summary', '⚙️ Settings'],
    ['ℹ️ Help']
  ]).resize();
};

// Back to main menu button
const getBackToMainMenu = () => {
  return Markup.keyboard([['🏠 Main Menu']]).resize();
};

// Weather menu keyboard
const getWeatherMenu = () => {
  return Markup.keyboard([
    ['🌤️ Current Weather', '🌡️ Temperature'],
    ['💨 Wind', '🌧️ Precipitation'],
    ['🔙 Back']
  ]).resize();
};

// Air Quality menu keyboard
const getAirQualityMenu = () => {
  return Markup.keyboard([
    ['🌬️ Current AQI', '📊 AQI Map'],
    ['🏙️ By City', '🔙 Back']
  ]).resize();
};

// Exchange Rates menu keyboard
const getExchangeMenu = () => {
  return Markup.keyboard([
    ['💵 USD', '💶 EUR', '🇹🇭 THB'],
    ['🇻🇳 VND', '🇸🇬 SGD', '🔙 Back']
  ]).resize();
};

// Economic Data menu keyboard
const getEconomicMenu = () => {
  return Markup.keyboard([
    ['📈 GDP', '📉 Inflation'],
    ['💹 Exchange Rate', '🔙 Back']
  ]).resize();
};

// Settings menu keyboard
const getSettingsMenu = () => {
  return Markup.keyboard([
    ['🌍 Language', '🔔 Notifications'],
    ['📱 Theme', '🔙 Back']
  ]).resize();
};

// Inline keyboard for AQI details
const getAqiDetailsKeyboard = (locationId) => {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔄 Refresh', `refresh_aqi:${locationId}`)],
    [Markup.button.callback('📊 View History', `aqi_history:${locationId}`)],
    [Markup.button.callback('📍 View on Map', `aqi_map:${locationId}`)]
  ]);
};

// Inline keyboard for weather details
const getWeatherDetailsKeyboard = (locationId) => {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔄 Refresh', `refresh_weather:${locationId}`)],
    [Markup.button.callback('🌡️ 24h Forecast', `forecast_24h:${locationId}`)],
    [Markup.button.callback('📅 7-Day Forecast', `forecast_7d:${locationId}`)]
  ]);
};

// Inline keyboard for exchange rate details
const getExchangeDetailsKeyboard = (currency) => {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔄 Refresh', `refresh_exchange:${currency}`)],
    [Markup.button.callback('📈 View Chart', `chart_exchange:${currency}`)],
    [Markup.button.callback('📅 Historical Data', `history_exchange:${currency}`)]
  ]);
};

// Inline keyboard for economic data
const getEconomicDataKeyboard = (dataType) => {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📈 View Chart', `chart_${dataType}`)],
    [Markup.button.callback('📅 Historical Data', `history_${dataType}`)],
    [Markup.button.callback('ℹ️ More Info', `info_${dataType}`)]
  ]);
};

// Inline keyboard for UV index details
const getUVDetailsKeyboard = () => {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🔄 Refresh', 'refresh_uv')],
    [Markup.button.callback('ℹ️ UV Protection Tips', 'uv_tips')],
    [Markup.button.callback('🏠 Main Menu', 'main_menu')]
  ]);
};

// Remove keyboard
const removeKeyboard = Markup.removeKeyboard();

module.exports = {
  getMainMenu,
  getBackToMainMenu,
  getWeatherMenu,
  getAirQualityMenu,
  getExchangeMenu,
  getEconomicMenu,
  getSettingsMenu,
  getAqiDetailsKeyboard,
  getWeatherDetailsKeyboard,
  getExchangeDetailsKeyboard,
  getEconomicDataKeyboard,
  getUVDetailsKeyboard,
  removeKeyboard
};
