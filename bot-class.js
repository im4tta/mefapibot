const https = require('https');
const express = require('express');
const fs = require('fs');
const cors = require('cors');
const axios = require('axios');
const db = require('./database');
require('dotenv').config();

// ENHANCED DATA PORTAL BOT - 24/7 with Webhook Support
class WebhookDataPortalBot {
  constructor() {
    this.botToken = process.env.BOT_TOKEN;
    this.isRunning = false;
    this.restartAttempts = 0;
    this.maxRestartAttempts = 10;
    this.lastHealthCheck = Date.now();
    this.uptime = 0;
    // Prefer explicit WEBHOOK_URL, else derive from Vercel deployment URL
    this.webhookUrl = process.env.WEBHOOK_URL || process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}/webhook` : null;
    this.mefApiBaseUrl = process.env.MEF_API_URL || 'https://data.mef.gov.kh/api/v1';
    
    // Cache for API responses (5 minutes TTL)
    this.cache = {
      aqi: { data: null, timestamp: 0 },
      weather: { data: null, timestamp: 0 },
      exchange: { data: null, timestamp: 0 },
      uv: { data: null, timestamp: 0 },
      csxIndex: { data: null, timestamp: 0 },
      csxSummary: { data: null, timestamp: 0 },
      gdp: { data: null, timestamp: 0 },
      economic: { data: null, timestamp: 0 }
    };
    
    this.stats = {
      messagesProcessed: 0,
      apiErrors: 0,
      restarts: 0,
      lastError: null,
      webhookCalls: 0,
      apiCalls: 0,
      cacheHits: 0
    };
    
    // SIMPLIFIED HTTP CLIENT - Removed complex configuration that may cause issues
    this.http = axios.create({
      baseURL: this.mefApiBaseUrl,
      timeout: 15000,
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    
    // Performance monitoring
    this.startTime = Date.now();
    this.healthCheckInterval = null;
    this.dailyTimer = null;
    
    console.log('🤖 Enhanced Data Portal Bot with Webhook Support Initialized');

    // Fail fast if BOT_TOKEN is missing
    if (!this.botToken) {
      this.log('CONFIG_ERROR', 'BOT_TOKEN is not set. Configure BOT_TOKEN as an environment variable');
      throw new Error('BOT_TOKEN is required');
    }
  }

  // Enhanced logging with timestamp and statistics
  log(level, message, data = null) {
    const timestamp = new Date().toISOString();
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    
    const logLine = `[${timestamp}] [${uptime}s] ${level}: ${message}`;
    if (data) console.log(logLine, data);
    else console.log(logLine);
    
    // Write to log file (optional for Vercel)
    this.writeLog(level, message, data);
  }

  writeLog(level, message, data) {
    const timestamp = new Date().toISOString();
    const logEntry = {
      time: timestamp,
      level,
      message,
      stats: this.stats
    };
    
    if (data) logEntry.data = data;
    
    try {
      // Only write logs in non-serverless environments
      if (!process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME) {
        fs.appendFileSync('logs/data-portal-bot.log', JSON.stringify(logEntry) + '\n');
      }
    } catch (error) {
      console.error('Failed to write log:', error);
    }
  }

  // Send chat action (e.g., typing) to Telegram
  async sendChatAction(chatId, action) {
    try {
      await this.apiCall(`https://api.telegram.org/bot${this.botToken}/sendChatAction`, {
        method: 'POST',
        body: { chat_id: chatId, action }
      });
    } catch (error) {
      this.log('CHAT_ACTION_ERROR', error.message, { chatId, action });
    }
  }

  // Make API calls to Telegram
  // Make API calls to Telegram
  async apiCall(url, options = {}) {
    const maxRetries = 3;
    let retryCount = 0;
    
    while (retryCount < maxRetries) {
      try {
        // Use longer timeout for getUpdates (long polling) vs other API calls
        const isGetUpdates = url.includes('/getUpdates');
        const timeout = isGetUpdates ? 30000 : 15000; // 30s for polling, 15s for other calls
        
        const response = await axios({
          method: options.method || 'GET',
          url,
          headers: {
            'Content-Type': 'application/json',
            ...options.headers
          },
          data: options.body,
          timeout: timeout
        });
        return response.data;
      } catch (error) {
        retryCount++;
        
        // Don't retry on certain errors
        if (error.response && error.response.status >= 400 && error.response.status < 500) {
          this.log('API_ERROR', `Failed to call ${url}`, error.message);
          throw error;
        }
        
        // Log retry attempts
        if (retryCount < maxRetries) {
          this.log('API_RETRY', `Retrying API call (${retryCount}/${maxRetries}) after error: ${error.message}`);
          await new Promise(resolve => setTimeout(resolve, 1000 * retryCount)); // Exponential backoff
        } else {
          this.log('API_ERROR', `Failed to call ${url} after ${maxRetries} retries`, error.message);
          throw error;
        }
      }
    }
  }

  // Update Telegram slash commands shown in the left command menu
  async updateBotCommands() {
    try {
      const commands = [
        { command: 'start', description: 'Open main menu' },
        { command: 'aqi', description: 'Air Quality Index (Realtime)' },
        { command: 'weather', description: 'Current weather (Realtime)' },
        { command: 'exchange', description: 'USD/KHR exchange rate (Realtime)' },
        { command: 'csx_index', description: 'CSX index (Realtime)' },
        { command: 'csx_summary', description: 'CSX market summary (Realtime)' },
        { command: 'stats', description: 'Bot statistics' },
        { command: 'update', description: 'Refresh cached data and menu' },
        { command: 'health', description: 'Bot health status' },
        { command: 'csx_curl', description: 'Show CSX curl examples' }
      ];

      const url = `https://api.telegram.org/bot${this.botToken}/setMyCommands`;
      const response = await this.apiCall(url, {
        method: 'POST',
        body: { commands }
      });

      if (response.ok) {
        this.log('COMMANDS_UPDATE', 'Slash commands updated');
      } else {
        this.log('COMMANDS_UPDATE_ERROR', response.description || 'Unknown error');
      }
    } catch (error) {
      this.log('COMMANDS_UPDATE_ERROR', error.message);
    }
  }

  // Check if a user is an admin (supports ADMIN_USER_ID and ADMIN_USER_IDS)
  isAdmin(userId) {
    const single = (process.env.ADMIN_USER_ID || '').trim();
    const listRaw = (process.env.ADMIN_USER_IDS || '').trim();
    const list = listRaw
      ? listRaw.split(',').map(s => s.trim()).filter(Boolean)
      : [];
    const all = [single, ...list].filter(Boolean);
    return all.some(id => String(id) === String(userId));
  }

  // FIXED: Simplified MEF API data fetching with better error handling
  async fetchMefData(endpoint, cacheKey, forceRefresh = false) {
    const CACHE_TTL = 5 * 60 * 1000; // 5 minutes cache
    const now = Date.now();

    // Serve from cache if fresh
    if (!forceRefresh && this.cache[cacheKey]?.data && (now - this.cache[cacheKey].timestamp < CACHE_TTL)) {
      this.stats.cacheHits++;
      return this.cache[cacheKey].data;
    }

    const fullUrl = `${this.mefApiBaseUrl}${endpoint}`;
    this.log('MEF_API_CALL', `Fetching ${fullUrl}`);

    try {
      this.stats.apiCalls++;
      
      // SIMPLIFIED: Direct axios call with minimal configuration
      const response = await this.http.get(endpoint, {
        validateStatus: (status) => status >= 200 && status < 300
      });

      this.log('MEF_API_RESPONSE', `Got response for ${endpoint}`, { 
        status: response.status,
        contentType: response.headers['content-type'],
        dataType: typeof response.data
      });

      // Handle different response formats
      let payload = response.data;
      
      // Unwrap { data: [...] } responses if they exist
      if (payload && typeof payload === 'object' && payload.data !== undefined) {
        payload = payload.data;
      }
      
      if (payload !== undefined && payload !== null) {
        this.cache[cacheKey] = { data: payload, timestamp: now };
        this.log('MEF_API_SUCCESS', `Successfully cached ${cacheKey}`, { 
          recordCount: Array.isArray(payload) ? payload.length : 'object',
          timestamp: new Date().toISOString()
        });
        return payload;
      }
      
      throw new Error('Empty response from MEF API');
      
    } catch (error) {
      this.stats.apiErrors++;
      const status = error.response?.status;
      const errorData = error.response?.data;
      
      this.log('MEF_API_ERROR', `Failed to fetch ${endpoint}`, { 
        error: error.message,
        status: status,
        code: error.code,
        dataType: errorData ? typeof errorData : 'no data',
        url: fullUrl
      });

      // Fallback to expired cache if available
      if (this.cache[cacheKey]?.data) {
        this.log('CACHE_FALLBACK', 'Using expired cache data due to API failure');
        return this.cache[cacheKey].data;
      }

      // Enhanced error message
      let errorMsg = `MEF API Error for ${endpoint}: ${error.message}`;
      if (status) errorMsg += ` (Status: ${status})`;
      if (errorData) errorMsg += ` (Data: ${JSON.stringify(errorData).substring(0, 200)}...)`;
      
      throw new Error(errorMsg);
    }
  }

  // Setup webhook with Telegram
  async setupWebhook(webhookUrl) {
    try {
      const url = `https://api.telegram.org/bot${this.botToken}/setWebhook`;
      const response = await this.apiCall(url, {
        method: 'POST',
        body: {
          url: webhookUrl,
          max_connections: 100,
          allowed_updates: ['message', 'callback_query']
        }
      });

      if (response.ok) {
        this.log('WEBHOOK_SETUP', `Webhook set to ${webhookUrl}`);
        return true;
      } else {
        throw new Error(response.description);
      }
    } catch (error) {
      this.log('WEBHOOK_ERROR', error.message);
      return false;
    }
  }

  // Handle webhook updates
  async handleWebhookUpdate(update) {
    this.stats.webhookCalls++;
    this.log('WEBHOOK', 'Received update via webhook', { type: update.update_id });

    try {
      this.stats.messagesProcessed++;

      // Handle callback queries (button clicks)
      if (update.callback_query) {
        const callbackQuery = update.callback_query;
        const chatId = callbackQuery.message.chat.id;
        const data = callbackQuery.data;
        const messageId = callbackQuery.message.message_id;
        
        // Track user in DB
        try {
          await db.createOrUpdateUser(callbackQuery.from);
        } catch (e) {
          this.log('DB_USER_ERROR', 'Failed to upsert user from callback', e.message);
        }
        
        this.log('BUTTON', `Pressed: ${data}`, { 
          from: callbackQuery.from.username,
          chatId,
          messageId
        });

        // Answer callback to remove loading state
        await this.apiCall(`https://api.telegram.org/bot${this.botToken}/answerCallbackQuery`, {
          method: 'POST',
          body: { callback_query_id: callbackQuery.id }
        });

        // Handle button actions with proper error handling
        try {
          const isRefresh = data.startsWith('refresh_');
          const command = data.replace('refresh_', '');
          
          switch (command) {
            case 'aqi':
              await this.handleAQICommand(chatId, isRefresh);
              break;
            case 'weather':
              await this.handleWeatherCommand(chatId, isRefresh);
              break;
            case 'exchange':
              await this.handleExchangeCommand(chatId, isRefresh);
              break;
            case 'csx_index':
              await this.handleCSXIndexCommand(chatId, isRefresh);
              break;
            case 'csx_summary':
              await this.handleCSXSummaryCommand(chatId, isRefresh);
              break;
            case 'admin_users': {
              const fromId = update.callback_query?.from?.id;
              if (!this.isAdmin(fromId)) {
                await this.sendMessage(chatId, '⛔️ Unauthorized. Admin only.');
                break;
              }
              try {
                const users = await db.getAllUsers();
                const total = users.length;
                const max = 50;
                const lines = users.slice(0, max).map(u => {
                  const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
                  const tag = u.username ? `@${u.username}` : '';
                  const flags = `${u.is_admin ? '👑' : ''}${u.is_subscribed ? '✅' : '❌'}`;
                  const seen = u.last_seen ? new Date(u.last_seen).toISOString() : '';
                  return `• ${u.user_id} ${tag} ${name} ${flags} ${seen}`.replace(/\s+/g, ' ').trim();
                });
                let message = `👥 Users (${total})\n\n` + (lines.join('\n') || 'No users found.');
                if (total > max) message += `\n\n…showing ${max} of ${total}.`;
                const keyboard = { inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] };
                await this.sendMessage(chatId, message, keyboard);
              } catch (e) {
                await this.sendMessage(chatId, '❌ Failed to load users.');
              }
              break;
            }
            case 'admin_health':
              await this.handleHealthCommand(chatId);
              break;
            case 'admin_refresh':
              // Force refresh all data
              Object.keys(this.cache).forEach(key => {
                this.cache[key].timestamp = 0;
              });
              await this.sendMessage(chatId, '🔄 Cache refreshed.');
              await this.handleStartCommand(chatId);
              break;
            case 'admin_broadcast':
              if (this.isAdmin(update.callback_query?.from?.id)) {
                await this.sendMessage(chatId, '📡 Starting daily broadcast with full statistics...\n\n⏳ Please wait, this may take a few minutes...');
                
                try {
                  const broadcastStats = await this.runDailyBroadcast();
                  
                  if (broadcastStats) {
                    let report = `📡 *Daily Broadcast Completed!*\n\n`;
                    report += `📊 *Overall Statistics:*\n`;
                    report += `👥 Subscribed users: ${broadcastStats.users}\n`;
                    report += `📨 Total messages: ${broadcastStats.totals.messages}\n`;
                    report += `✅ Success rate: ${broadcastStats.totals.successRate}\n`;
                    report += `✅ Successful: ${broadcastStats.totals.success}\n`;
                    report += `❌ Failed: ${broadcastStats.totals.failed}\n\n`;
                    
                    report += `📈 *Message Breakdown:*\n`;
                    report += `💱 Exchange: ${broadcastStats.messages.exchange.success}/${broadcastStats.messages.exchange.total} (${broadcastStats.messages.exchange.successRate}%)\n`;
                    report += `🌤️ Weather: ${broadcastStats.messages.weather.success}/${broadcastStats.messages.weather.total} (${broadcastStats.messages.weather.successRate}%)\n`;
                    report += `🌬️ AQI: ${broadcastStats.messages.aqi.success}/${broadcastStats.messages.aqi.total} (${broadcastStats.messages.aqi.successRate}%)\n`;
                    report += `☀️ UV Index: ${broadcastStats.messages.uv.success}/${broadcastStats.messages.uv.total} (${broadcastStats.messages.uv.successRate}%)\n\n`;
                    
                    // Show failed users if any
                    const allFailedUsers = [
                      ...broadcastStats.messages.exchange.failedUsers || [],
                      ...broadcastStats.messages.weather.failedUsers || [],
                      ...broadcastStats.messages.aqi.failedUsers || [],
                      ...broadcastStats.messages.uv.failedUsers || []
                    ];
                    
                    if (allFailedUsers.length > 0) {
                      const uniqueFailedUsers = allFailedUsers.reduce((acc, user) => {
                        if (!acc.find(u => u.user_id === user.user_id)) {
                          acc.push(user);
                        }
                        return acc;
                      }, []);
                      
                      report += `❌ *Failed Users (first 5):*\n`;
                      uniqueFailedUsers.slice(0, 5).forEach((user, index) => {
                        const displayName = user.username !== 'N/A' ? `@${user.username}` : user.name;
                        report += `${index + 1}. ${displayName} (${user.user_id})\n`;
                      });
                      
                      if (uniqueFailedUsers.length > 5) {
                        report += `... and ${uniqueFailedUsers.length - 5} more\n`;
                      }
                    }
                    
                    await this.sendMessage(chatId, report, { 
                      parse_mode: 'Markdown'
                    });
                  } else {
                    await this.sendMessage(chatId, '✅ Daily broadcast completed but no statistics were returned.');
                  }
                } catch (error) {
                  console.error('Daily broadcast error:', error);
                  await this.sendMessage(chatId, `❌ Daily broadcast failed: ${error.message}`);
                }
              } else {
                await this.sendMessage(chatId, '⛔️ Unauthorized. Admin only.');
              }
              break;
            case 'main_menu':
              this.handleStartCommand(chatId);
              break;
            case 'view_all_aqi':
              await this.handleAllAQICommand(chatId);
              break;
            default:
              // Fallback for unknown callbacks
              await this.sendMessage(chatId, '⚠️ Unknown action. Please use the menu below.', this.getMainMenuKeyboard());
          }
        } catch (error) {
          this.log('CALLBACK_ERROR', `Error handling callback ${data}`, error.message);
          await this.sendMessage(chatId, 
            '❌ *An error occurred*\n\n' +
            'Sorry, I encountered an error processing your request. Please try again later.',
            this.getMainMenuKeyboard()
          );
        }
        
        // Delete the old message with buttons to prevent multiple clicks
        try {
          await this.apiCall(`https://api.telegram.org/bot${this.botToken}/deleteMessage`, {
            method: 'POST',
            body: {
              chat_id: chatId,
              message_id: messageId
            }
          });
        } catch (deleteError) {
          this.log('MESSAGE_DELETE_ERROR', 'Failed to delete message', deleteError.message);
        }
        
        return;
      }
      
      // Handle regular messages
      if (update.message) {
        const message = update.message;
        const chatId = message.chat.id;
        const text = message.text || '';
        const isCommand = text.startsWith('/');
        
        // Track user in DB
        try {
          await db.createOrUpdateUser(message.from);
        } catch (e) {
          this.log('DB_USER_ERROR', 'Failed to upsert user from message', e.message);
        }
        
        this.log('MESSAGE', `Received: ${text}`, { 
          from: message.from?.username,
          chatId,
          isCommand
        });
        
        try {
          // Handle commands
          if (text.startsWith('/aqi') || text === '🌬️ AQI') {
            const isRefresh = text.includes('refresh');
            await this.handleAQICommand(chatId, isRefresh);
          } else if (text.startsWith('/weather') || text === '🌤️ Weather') {
            const isRefresh = text.includes('refresh');
            await this.handleWeatherCommand(chatId, isRefresh);
          } else if (text.startsWith('/exchange') || text === '💱 Exchange Rate' || text === '💱 Exchange') {
            const isRefresh = text.includes('refresh');
            await this.handleExchangeCommand(chatId, isRefresh);
          } else if (text.startsWith('/csx_index') || text === '📊 CSX Index') {
            const isRefresh = text.includes('refresh');
            await this.handleCSXIndexCommand(chatId, isRefresh);
          } else if (text.startsWith('/csx_summary') || text === '📈 CSX Summary') {
            const isRefresh = text.includes('refresh');
            await this.handleCSXSummaryCommand(chatId, isRefresh);
          } else if (text === '/start') {
            this.handleStartCommand(chatId);
          } else if (text === '/health') {
            this.handleHealthCommand(chatId);
          } else if (text === '/stats' || text === '📊 Stats') {
            this.handleStatsCommand(chatId);
          } else {
            await this.sendMessage(chatId, '⚠️ Unknown command. Please use the menu below.', this.getMainMenuKeyboard());
          }
        } catch (error) {
          this.log('COMMAND_ERROR', error.message, { chatId, command: text });
          this.sendMessage(chatId, '❌ Command failed. Please try again.');
        }
      }
    } catch (error) {
      this.log('UPDATE_ERROR', error.message);
    }
  }

  // Command handlers (simplified versions)
  async handleAQICommand(chatId, isRefresh = false) {
    this.log('COMMAND', isRefresh ? 'Refreshing AQI data' : 'AQI request');
    
    try {
      await this.sendChatAction(chatId, 'typing');
      const aqiData = await this.fetchMefData('/realtime-api/aqi', 'aqi', isRefresh);
      
      const list = Array.isArray(aqiData)
        ? aqiData
        : Array.isArray(aqiData?.data)
          ? aqiData.data
          : Array.isArray(aqiData?.list)
            ? aqiData.list
            : null;

      if (!list || list.length === 0) {
        throw new Error('No AQI data received');
      }
      
      // Simple AQI message
      let message = '🌬️ *AIR QUALITY INDEX - CAMBODIA*\n\n';
      
      const sorted = [...list].slice(0, 5);
      sorted.forEach((item, i) => {
        const name = item.name || `Location ${i + 1}`;
        const aqi = item.aqi || 'N/A';
        message += `${i + 1}. ${name}: AQI ${aqi}\n`;
      });
      
      message += '\n📌 Source: Data Portal (Realtime)';
      
      await this.sendMessage(chatId, message, { 
        inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
      });
      
    } catch (error) {
      this.log('AQI_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to fetch AQI data. Please try again later.');
    }
  }

  async handleWeatherCommand(chatId, isRefresh = false) {
    try {
      await this.sendChatAction(chatId, 'typing');
      const weatherData = await this.fetchMefData('/realtime-api/weather', 'weather', isRefresh);
      
      const list = Array.isArray(weatherData) ? weatherData : [];
      if (!list.length) throw new Error('No weather data received');

      let message = '🌤️ *WEATHER - CAMBODIA*\n\n';
      
      list.slice(0, 5).forEach((item, i) => {
        const name = item.name || `Location ${i + 1}`;
        const temp = item.temp_c || item.temperature_celsius || 'N/A';
        const condition = item.condition?.text || item.condition || '';
        message += `${i + 1}. ${name}: ${temp}°C${condition ? ` | ${condition}` : ''}\n`;
      });
      
      message += '\n📌 Source: Data Portal (Realtime)';
      
      await this.sendMessage(chatId, message, { 
        inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
      });
      
    } catch (error) {
      this.log('WEATHER_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to fetch weather data. Please try again later.');
    }
  }

  async handleExchangeCommand(chatId, isRefresh = false) {
    try {
      const data = await this.fetchMefData('/realtime-api/exchange-rate', 'exchange', isRefresh);
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
      
      if (!list.length) throw new Error('No exchange rate data received');

      let message = '💱 *EXCHANGE RATES - KHR*\n\n';
      
      list.forEach((rate, i) => {
        const currency = rate.currency || rate.currency_id || `CUR${i + 1}`;
        const value = rate.average || rate.rate || rate.value || 'N/A';
        message += `• ${currency}: ${typeof value === 'number' ? value.toLocaleString() : value} ៛\n`;
      });
      
      message += '\n📌 Source: Data Portal (Realtime)';
      
      await this.sendMessage(chatId, message, { 
        inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
      });
      
    } catch (error) {
      this.log('EXCHANGE_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to fetch exchange rates. Please try again later.');
    }
  }

  async handleCSXIndexCommand(chatId, isRefresh = false) {
    try {
      const indexData = await this.fetchMefData('/realtime-api/csx-index', 'csxIndex', isRefresh);
      const payload = Array.isArray(indexData) ? indexData[0] : (indexData?.data || indexData);
      
      if (!payload || payload.value == null) {
        throw new Error('No CSX index data');
      }

      const message = `📈 *CSX INDEX (Realtime)*\n\n` +
                      `Index: ${Number(payload.value).toLocaleString()}\n` +
                      `Change: ${payload.change ?? 'N/A'} (${payload.change_percent ?? 'N/A'}%)\n` +
                      `Time: ${payload.index_time ?? 'N/A'}\n\n` +
                      `📌 Source: Data Portal (CSX)`;

      await this.sendMessage(chatId, message, { 
        inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
      });
      
    } catch (error) {
      this.log('CSX_INDEX_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to fetch CSX index. Please try again later.');
    }
  }

  async handleCSXSummaryCommand(chatId, isRefresh = false) {
    try {
      const summaryData = await this.fetchMefData('/realtime-api/csx-summary', 'csxSummary', isRefresh);
      const list = Array.isArray(summaryData?.data) ? summaryData.data : Array.isArray(summaryData) ? summaryData : [];
      
      if (!list.length) throw new Error('No CSX summary data');

      let message = `📊 *CSX TRADE SUMMARY*\n\n`;
      
      list.slice(0, 10).forEach((item) => {
        const stock = item.stock || item.name || 'N/A';
        const close = item.close || 'N/A';
        const change = item.change || 'N/A';
        message += `${stock}: ${close} (${change})\n`;
      });

      message += `\n📌 Source: Data Portal (CSX)`;

      await this.sendMessage(chatId, message, { 
        inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
      });
      
    } catch (error) {
      this.log('CSX_SUMMARY_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to fetch CSX summary. Please try again later.');
    }
  }

  async handleAllAQICommand(chatId) {
    // Simplified version for Vercel
    await this.handleAQICommand(chatId, true);
  }

  getMainMenuKeyboard() {
    return {
      reply_markup: {
        resize_keyboard: true,
        one_time_keyboard: false,
        keyboard: [
          [{ text: '🌬️ AQI' }, { text: '🌤️ Weather' }],
          [{ text: '💱 Exchange' }, { text: '📊 CSX Index' }],
          [{ text: '📈 CSX Summary' }, { text: '📊 Stats' }],
          [{ text: '🔄 Refresh Data' }]
        ]
      }
    };
  }

  handleStartCommand(chatId) {
    const message = '🤖 *Data Portal Bot*\n\n' +
                   '📋 Select an option below:\n\n' +
                   '• 🌬️ AQI - Air Quality Index\n' +
                   '• 🌤️ Weather - Current conditions\n' +
                   '• 💱 Exchange - USD/KHR rates\n' +
                   '• 📊 CSX Index - Cambodia Securities Exchange Index\n' +
                   '• 📈 CSX Summary - CSX market summary\n\n' +
                   '⚡ *Real-time Data* | 🔄 *Auto-updating*';
    
    this.sendMessage(chatId, message, this.getMainMenuKeyboard());
    this.log('COMMAND_SUCCESS', 'Start menu sent');
  }

  handleHealthCommand(chatId) {
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    const memoryUsage = process.memoryUsage();
    const memoryMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);
    
    const message = `📊 *BOT HEALTH STATUS*\n\n` +
                   `✅ Status: Healthy\n` +
                   `⏱️ Uptime: ${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m\n` +
                   `💾 Memory: ${memoryMB}MB\n` +
                   `📈 Messages: ${this.stats.messagesProcessed}\n` +
                   `🌐 Webhook Calls: ${this.stats.webhookCalls}\n` +
                   `🏗️ Platform: Vercel`;
    
    this.sendMessage(chatId, message, { 
      inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
    });
  }

  handleStatsCommand(chatId) {
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    
    const message = `📈 *BOT STATISTICS*\n\n` +
                   `⏱️ Runtime: ${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m\n` +
                   `📨 Messages: ${this.stats.messagesProcessed}\n` +
                   `❌ API Errors: ${this.stats.apiErrors}\n` +
                   `🌐 Webhook Calls: ${this.stats.webhookCalls}\n` +
                   `🔧 Cache Hits: ${this.stats.cacheHits}\n` +
                   `🏗️ Platform: Vercel`;
    
    this.sendMessage(chatId, message, { 
      inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
    });
  }

  // Simplified daily broadcast for Vercel (would need external scheduler)
  async runDailyBroadcast() {
    this.log('BROADCAST', 'Starting daily push');
    try {
      const users = await db.getSubscribedUsers();
      if (!users || users.length === 0) {
        this.log('BROADCAST_SKIP', 'No users to broadcast');
        return;
      }

      // Fetch data concurrently
      const [aqiData, weatherData, exchangeData, uvData] = await Promise.all([
        this.fetchMefData('/realtime-api/aqi', 'aqi', true),
        this.fetchMefData('/realtime-api/weather', 'weather', true),
        this.fetchMefData('/realtime-api/exchange-rate', 'exchange', true),
        this.fetchMefData('/realtime-api/uv', 'uv', true)
      ]);

      const aqiList = Array.isArray(aqiData)
        ? aqiData
        : Array.isArray(aqiData?.data)
          ? aqiData.data
          : Array.isArray(aqiData?.list)
            ? aqiData.list
            : [];

      const uvList = Array.isArray(uvData?.data) ? uvData.data : Array.isArray(uvData) ? uvData : [];

      const exchangeMsg = this.composeDailyExchangeSummary(Array.isArray(exchangeData) ? exchangeData : []);
      const weatherMsg = this.composeDailyWeatherSummary(Array.isArray(weatherData) ? weatherData : []);
      const aqiMsg = this.composeDailyAQISummary(aqiList || []);
      const uvMsg = this.composeDailyUVSummary(uvList || []);

      const throttle = async (ms) => new Promise(r => setTimeout(r, ms));
      const sendToAll = async (text, keyboard = null, messageType = 'message') => {
        let ok = 0, fail = 0;
        const failedUsers = [];
        const startTime = Date.now();
        
        for (const u of users) {
          const chatId = u.user_id;
          try {
            await this.sendMessage(chatId, text, keyboard || this.getMainMenuKeyboard());
            ok++;
          } catch (e) {
            fail++;
            failedUsers.push({
              user_id: chatId,
              username: u.username || 'N/A',
              name: `${u.first_name || ''} ${u.last_name || ''}`.trim() || 'N/A',
              error: e.message
            });
            this.log('BROADCAST_SEND_ERROR', e.message, { chatId, username: u.username });
          }
          await throttle(40);
        }
        
        const duration = Date.now() - startTime;
        const result = { 
          messageType,
          success: ok, 
          failed: fail, 
          total: users.length,
          successRate: ((ok / users.length) * 100).toFixed(1),
          duration: `${(duration / 1000).toFixed(1)}s`,
          failedUsers: failedUsers.slice(0, 5) // Limit to first 5 failed users for logging
        };
        
        this.log('BROADCAST_MESSAGE_STATS', `${messageType}: ${ok}/${users.length} delivered (${result.successRate}%)`, result);
        return result;
      };

      // Send all broadcast messages with detailed tracking
      console.log(`📡 Starting broadcast to ${users.length} subscribed users...`);
      
      const res1 = await sendToAll(exchangeMsg, null, 'Exchange Rates');
      const res2 = await sendToAll(weatherMsg, null, 'Weather');
      const res3 = await sendToAll(aqiMsg, { inline_keyboard: [[{ text: '📊 View All AQI', callback_data: 'view_all_aqi' }]] }, 'AQI');
      const res4 = await sendToAll(uvMsg, { inline_keyboard: [[{ text: '☀️ View Full UV Data', callback_data: 'refresh_uv' }]] }, 'UV Index');

      // Calculate overall statistics
      const totalMessages = res1.total + res2.total + res3.total + res4.total;
      const totalSuccess = res1.success + res2.success + res3.success + res4.success;
      const totalFailed = res1.failed + res2.failed + res3.failed + res4.failed;
      const overallSuccessRate = ((totalSuccess / totalMessages) * 100).toFixed(1);
      
      const broadcastSummary = {
        users: users.length,
        messages: {
          exchange: res1,
          weather: res2,
          aqi: res3,
          uv: res4
        },
        totals: {
          messages: totalMessages,
          success: totalSuccess,
          failed: totalFailed,
          successRate: `${overallSuccessRate}%`
        }
      };

      this.log('BROADCAST_DONE', `Daily broadcast completed - ${totalSuccess}/${totalMessages} messages delivered (${overallSuccessRate}%)`, broadcastSummary);
      
      // Log summary to console for easy monitoring
      console.log(`\n📊 BROADCAST SUMMARY:`);
      console.log(`   👥 Users: ${users.length} subscribed`);
      console.log(`   📨 Messages: ${totalMessages} total`);
      console.log(`   ✅ Success: ${totalSuccess} (${overallSuccessRate}%)`);
      console.log(`   ❌ Failed: ${totalFailed}`);
      console.log(`   📈 Breakdown:`);
      console.log(`      💱 Exchange: ${res1.success}/${res1.total} (${res1.successRate}%)`);
      console.log(`      🌤️ Weather: ${res2.success}/${res2.total} (${res2.successRate}%)`);
      console.log(`      🌬️ AQI: ${res3.success}/${res3.total} (${res3.successRate}%)`);
      console.log(`      ☀️ UV: ${res4.success}/${res4.total} (${res4.successRate}%)`);
      
      return broadcastSummary;
    } catch (error) {
      this.log('BROADCAST_FATAL', error.message);
      throw error;
    }
  }

  composeDailyExchangeSummary(rates) {
    if (!Array.isArray(rates) || rates.length === 0) {
      return '💱 Daily Exchange — Unable to fetch data today.';
    }
    const toValue = (obj) => obj?.average ?? obj?.rate ?? obj?.value ?? obj?.buy ?? obj?.sell ?? null;
    // Prefer code-based match; some responses include both name and code
    const find = (code) => rates.find(r => (r.currency_id || r.currency) === code);
    const usd = toValue(find('USD'));
    const eur = toValue(find('EUR'));
    const thb = toValue(find('THB'));
    const vnd = toValue(find('VND'));
    const updatedRaw = (find('USD')?.updated_at || find('USD')?.created_at || find('USD')?.last_updated || new Date().toISOString());
    const updated = new Date(updatedRaw);
    const safeUpdated = isNaN(updated.getTime()) ? new Date() : updated;
    return [
      '💱 Daily Exchange — USD/KHR',
      `USD: ${usd ? Number(usd).toLocaleString() : 'N/A'} ៛`,
      `EUR: ${eur ? Number(eur).toLocaleString() : 'N/A'} ៛ | THB: ${thb ? Number(thb).toLocaleString() : 'N/A'} ៛`,
      `VND: ${vnd ? Number(vnd).toLocaleString() : 'N/A'} ៛`,
      `🕒 Updated: ${safeUpdated.toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}`,
      '📌 Source: MEF Cambodia (Realtime)'
    ].join('\n');
  }

  composeDailyAQISummary(list) {
    if (!Array.isArray(list) || list.length === 0) {
      return '🌬️ Daily AQI — Unable to fetch data today.';
    }
    const severityMetric = (d) => {
      const aqi = Number(d.aqi);
      const pm25 = Number(d.pm2_5);
      const epa = Number(d.us_epa_index);
      const defra = Number(d.gb_defra_index);
      return Number.isFinite(aqi)
        ? aqi
        : Number.isFinite(pm25)
          ? pm25
          : Number.isFinite(epa)
            ? epa
            : Number.isFinite(defra)
              ? defra
              : -Infinity;
    };
    const fromAQI = (aqi) => {
      const v = Number(aqi);
      if (!Number.isFinite(v)) return { label: 'Unknown', emoji: '⚪' };
      if (v <= 50) return { label: 'Good', emoji: '🟢' };
      if (v <= 100) return { label: 'Moderate', emoji: '🟡' };
      if (v <= 150) return { label: 'USG', emoji: '🟠' };
      if (v <= 200) return { label: 'Unhealthy', emoji: '🟠' };
      if (v <= 300) return { label: 'Very Unhealthy', emoji: '🟣' };
      return { label: 'Hazardous', emoji: '🔴' };
    };
    const fromPM25 = (pm25) => {
      const v = Number(pm25);
      if (!Number.isFinite(v)) return { label: 'Unknown', emoji: '⚪' };
      if (v <= 12) return { label: 'Good', emoji: '🟢' };
      if (v <= 35.4) return { label: 'Moderate', emoji: '🟡' };
      if (v <= 55.4) return { label: 'USG', emoji: '🟠' };
      if (v <= 150.4) return { label: 'Unhealthy', emoji: '🟠' };
      if (v <= 250.4) return { label: 'Very Unhealthy', emoji: '🟣' };
      return { label: 'Hazardous', emoji: '🔴' };
    };
    const sorted = [...list].sort((a, b) => severityMetric(b) - severityMetric(a)).slice(0, 10);
    const lines = sorted.map((d, i) => {
      const aqi = d.aqi;
      const pm25 = d.pm2_5;
      let cat;
      if (aqi != null) cat = fromAQI(aqi);
      else if (pm25 != null) cat = fromPM25(pm25);
      else cat = { label: 'Unknown', emoji: '⚪' };
      const primary = aqi != null
        ? `AQI ${Number(aqi)}`
        : pm25 != null
          ? `PM2.5 ${Number(pm25).toFixed(1)} µg/m³`
          : `AQI N/A`;
      const name = d.name || `Location ${i + 1}`;
      return `${i + 1}. ${name} — ${cat.emoji} ${cat.label} | ${primary}`;
    });
    return [
      '🌬️ Daily AQI — Top 10 (worst)',
      ...lines,
      '🔎 Tap "View All AQI" for the full list',
      '📌 Source: MEF Cambodia (Realtime)'
    ].join('\n');
  }

  composeDailyWeatherSummary(weatherData) {
    if (!Array.isArray(weatherData) || weatherData.length === 0) {
      return '🌤️ Daily Weather — Unable to fetch data today.';
    }
    const sorted = [...weatherData].sort((a, b) => (Number(b.temp_c ?? b.temperature_celsius ?? -Infinity)) - (Number(a.temp_c ?? a.temperature_celsius ?? -Infinity))).slice(0, 5);
    const lines = sorted.map((d, i) => {
      const name = d.name || `Location ${i + 1}`;
      const tempC = d.temp_c ?? d.temperature_celsius ?? null;
      const cond = d.condition?.text || d.condition || '';
      const displayTemp = tempC != null ? `${Number(tempC).toFixed(1)}°C` : 'N/A';
      return `${i + 1}. ${name} — ${displayTemp}${cond ? ` | ${cond}` : ''}`;
    });
    const update = new Date().toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' });
    return [
      '🌤️ Daily Weather — Top 5 hottest',
      ...lines,
      `🕒 Updated: ${update}`,
      '📌 Source: MEF Cambodia (Realtime)'
    ].join('\n');
  }

  composeDailyUVSummary(uvList) {
    if (!Array.isArray(uvList) || uvList.length === 0) {
      return '☀️ Daily UV Index — Unable to fetch data today.';
    }
    
    // Sort by UV index (highest first) and take top 10
    const sorted = [...uvList].sort((a, b) => (Number(b.uv ?? 0)) - (Number(a.uv ?? 0))).slice(0, 10);
    
    // Find highest UV for overall warning
    const highest = sorted[0];
    const highestUV = Number(highest.uv ?? 0);
    const highestCategory = this.getUVCategory(highestUV);
    
    const lines = sorted.map((loc, i) => {
      const name = loc.name || `Location ${i + 1}`;
      const uv = loc.uv != null ? Number(loc.uv).toFixed(1) : 'N/A';
      const category = this.getUVCategory(uv);
      return `${i + 1}. ${name} — ${category.emoji} UV ${uv}`;
    });
    
    const update = new Date().toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' });
    
    // Add protection warning based on highest UV
    let warning = '';
    if (highestUV >= 8) {
      warning = '\n\n⚠️ VERY HIGH UV TODAY!\n• Minimize sun exposure 10am-4pm\n• Wear sunscreen SPF 30+\n• Seek shade & wear protective clothing';
    } else if (highestUV >= 6) {
      warning = '\n\n⚠️ HIGH UV TODAY!\n• Reduce sun exposure 10am-4pm\n• Wear sunscreen & hat\n• Seek shade when possible';
    } else if (highestUV >= 3) {
      warning = '\n\n💡 Moderate UV - Wear sunscreen SPF 30+';
    }
    
    return [
      '☀️ Daily UV Index — Top 10 highest',
      `🔝 Highest: ${highest.name} — ${highestCategory.emoji} UV ${highestUV.toFixed(1)} (${highestCategory.level})`,
      '',
      ...lines,
      warning,
      `\n🕒 Updated: ${update}`,
      '📌 Source: MEF Cambodia (Realtime)'
    ].join('\n');
  }

  getUVCategory(uvIndex) {
    const uv = Number(uvIndex);
    if (uv <= 2) return { level: 'Low', emoji: '🟢', color: 'green', risk: 'Low' };
    if (uv <= 5) return { level: 'Moderate', emoji: '🟡', color: 'yellow', risk: 'Moderate' };
    if (uv <= 7) return { level: 'High', emoji: '🟠', color: 'orange', risk: 'High' };
    if (uv <= 10) return { level: 'Very High', emoji: '🔴', color: 'red', risk: 'Very High' };
    return { level: 'Extreme', emoji: '🟣', color: 'purple', risk: 'Extreme' };
  }

  sendMessage(chatId, text, keyboard = null) {
    const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
    
    const messageData = {
      chat_id: chatId,
      text: text,
      parse_mode: 'Markdown'
    };
    
    if (keyboard) {
      if (keyboard.reply_markup) {
        messageData.reply_markup = keyboard.reply_markup;
      } else if (keyboard.inline_keyboard) {
        messageData.reply_markup = { inline_keyboard: keyboard.inline_keyboard };
      } else {
        messageData.reply_markup = keyboard;
      }
    }
    
    const postData = JSON.stringify(messageData);
    
    const options = {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };
    
    const req = https.request(url, options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const response = JSON.parse(data);
          if (response.ok) {
            this.log('MESSAGE_SENT', 'Response sent successfully', { chatId });
          } else {
            this.log('SEND_ERROR', response.description, { chatId, text: text.substring(0, 50) });
          }
        } catch (error) {
          this.log('SEND_ERROR', 'Failed to parse response', { error: error.message });
        }
      });
    });
    
    req.on('error', (error) => {
      this.log('REQUEST_ERROR', error.message, { chatId });
    });
    
    req.write(postData);
    req.end();
  }
}

module.exports = { WebhookDataPortalBot };