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
    // Prefer explicit WEBHOOK_URL, else derive from Fly app name if available
    this.webhookUrl = process.env.WEBHOOK_URL || (process.env.FLY_APP_NAME ? `https://${process.env.FLY_APP_NAME}.fly.dev/webhook` : null);
    this.mefApiBaseUrl = process.env.MEF_API_URL || 'https://data.mef.gov.kh/api/v1';
    
    // Add processed updates tracking to prevent duplicates
    this.processedUpdates = new Set();
    this.maxProcessedUpdates = 1000; // Keep track of last 1000 updates
    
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
      this.log('CONFIG_ERROR', 'BOT_TOKEN is not set. Configure BOT_TOKEN as a Fly secret or in .env');
      process.exit(1);
    }
  }

  // Enhanced logging with timestamp and statistics
  log(level, message, data = null) {
    const timestamp = new Date().toISOString();
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    
    const logLine = `[${timestamp}] [${uptime}s] ${level}: ${message}`;
    if (data) console.log(logLine, data);
    else console.log(logLine);
    
    // Write to log file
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
      fs.appendFileSync('logs/data-portal-bot.log', JSON.stringify(logEntry) + '\n');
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
        { command: 'uv', description: 'UV Index (Realtime)' },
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

  // Hidden admin panel command
  async handleAdminCommand(chatId, from) {
    if (!this.isAdmin(from?.id)) {
      await this.sendMessage(chatId, '⛔️ Unauthorized. Admin only.');
      return;
    }
    const keyboard = {
      inline_keyboard: [
        [
          { text: '🟢 Health', callback_data: 'admin_health' },
          { text: '🔄 Refresh Cache', callback_data: 'admin_refresh' }
        ],
        [ { text: '📢 Broadcast Now', callback_data: 'admin_broadcast' } ],
        [ { text: '👥 Users', callback_data: 'admin_users' } ],
        [ { text: '🏠 Main Menu', callback_data: 'main_menu' } ]
      ]
    };
    const message = '👑 Admin Panel\n\nThis command is hidden from users.';
    await this.sendMessage(chatId, message, keyboard);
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

  // Fetch data from CSV URL with simple parser and caching
  async fetchCsvData(csvUrl, cacheKey, forceRefresh = false) {
    const CACHE_TTL = 10 * 60 * 1000; // 10 minutes cache for CSV
    const now = Date.now();

    if (!forceRefresh && this.cache[cacheKey]?.data && (now - this.cache[cacheKey].timestamp < CACHE_TTL)) {
      this.stats.cacheHits++;
      return this.cache[cacheKey].data;
    }

    try {
      this.stats.apiCalls++;
      const response = await axios.get(csvUrl, {
        timeout: 20000,
        responseType: 'text',
        headers: {
          'Accept': 'text/csv, text/plain, */*',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121 Safari/537.36',
        }
      });

      const csvText = response.data;
      if (typeof csvText !== 'string' || !csvText.trim()) throw new Error('Empty CSV response');

      const records = this.parseCsv(csvText);
      if (!Array.isArray(records) || !records.length) throw new Error('CSV parse produced no records');

      this.cache[cacheKey] = { data: records, timestamp: now };
      return records;
    } catch (error) {
      this.log('CSV_FETCH_ERROR', error.message, { csvUrl });

      if (this.cache[cacheKey]?.data) {
        this.log('CACHE', 'Using expired CSV cache data due to fetch failure');
        return this.cache[cacheKey].data;
      }
      throw error;
    }
  }

  // Minimal CSV parser (handles quoted fields and commas)
  parseCsv(csvText) {
    const lines = csvText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim().length > 0);
    if (!lines.length) return [];
    const headers = this.splitCsvLine(lines[0]).map(h => h.trim());
    const records = [];
    for (let i = 1; i < lines.length; i++) {
      const fields = this.splitCsvLine(lines[i]);
      if (!fields.length || fields.every(f => f.trim() === '')) continue;
      const obj = {};
      for (let j = 0; j < headers.length; j++) {
        obj[headers[j]] = fields[j] !== undefined ? fields[j] : null;
      }
      records.push(obj);
    }
    return records;
  }

  // Split a single CSV line respecting quotes
  splitCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') { // escaped quote
            cur += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          out.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
      }
    }
    out.push(cur);
    return out;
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
    // Check for duplicate updates
    if (this.processedUpdates.has(update.update_id)) {
      this.log('DUPLICATE', `Skipping duplicate update ${update.update_id}`);
      return;
    }
    
    // Add to processed updates set
    this.processedUpdates.add(update.update_id);
    
    // Clean up old processed updates to prevent memory leak
    if (this.processedUpdates.size > this.maxProcessedUpdates) {
      const oldestUpdates = Array.from(this.processedUpdates).slice(0, 100);
      oldestUpdates.forEach(id => this.processedUpdates.delete(id));
    }
    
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
            case 'uv':
              await this.handleUVCommand(chatId, isRefresh);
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
            case 'uv_tips':
              await this.handleUVTipsCommand(chatId);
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
          // Handle menu button clicks
          if (!isCommand) {
            const lowerText = text.toLowerCase();
            if (lowerText.includes('aqi') || lowerText.includes('air quality')) {
              await this.handleAQICommand(chatId);
              return;
            } else if (lowerText.includes('weather')) {
              await this.handleWeatherCommand(chatId);
              return;
            } else if (lowerText.includes('exchange') || lowerText.includes('usd') || lowerText.includes('khr')) {
              await this.handleExchangeCommand(chatId);
              return;
            } else if ((lowerText.includes('csx') && lowerText.includes('index')) || text === '📊 CSX Index') {
              await this.handleCSXIndexCommand(chatId);
              return;
            } else if ((lowerText.includes('csx') && lowerText.includes('summary')) || text === '📈 CSX Summary') {
              await this.handleCSXSummaryCommand(chatId);
              return;
            } else if (lowerText.includes('stats')) {
              this.handleStatsCommand(chatId);
              return;
            } else if (lowerText.includes('update')) {
              // Force refresh all data
              Object.keys(this.cache).forEach(key => {
                this.cache[key].timestamp = 0;
              });
              await this.sendMessage(chatId, '🔄 Refreshing all data...');
              await this.handleStartCommand(chatId);
              return;
            } else if (lowerText.includes('refresh')) {
              // Force refresh all data
              Object.keys(this.cache).forEach(key => {
                this.cache[key].timestamp = 0;
              });
              await this.sendMessage(chatId, '🔄 Refreshing all data...');
              await this.handleStartCommand(chatId);
              return;
            } else if (lowerText.includes('start') || lowerText.includes('menu') || lowerText === '🏠') {
              await this.handleStartCommand(chatId);
              return;
            }
          }
          
          // Handle commands
          if (text.startsWith('/aqi') || text === '🌬️ AQI' || text === '🌬️ Air Quality') {
            const isRefresh = text.includes('refresh');
            await this.handleAQICommand(chatId, isRefresh);
          } else if (text.startsWith('/weather') || text === '🌤️ Weather') {
            const isRefresh = text.includes('refresh');
            await this.handleWeatherCommand(chatId, isRefresh);
          } else if (text.startsWith('/uv') || text === '☀️ UV' || text === '☀️ UV Index') {
            const isRefresh = text.includes('refresh');
            await this.handleUVCommand(chatId, isRefresh);
          } else if (text.startsWith('/exchange') || text === '💱 Exchange Rate' || text === '💱 Exchange' || text === '💱 Exchange Rates') {
            const isRefresh = text.includes('refresh');
            await this.handleExchangeCommand(chatId, isRefresh);
          } else if (text.startsWith('/csx_index') || text === '📊 CSX Index') {
            const isRefresh = text.includes('refresh');
            await this.handleCSXIndexCommand(chatId, isRefresh);
          } else if (text.startsWith('/csx_summary') || text === '📈 CSX Summary') {
            const isRefresh = text.includes('refresh');
            await this.handleCSXSummaryCommand(chatId, isRefresh);
          } else if (text === '⚙️ Settings') {
            await this.handleSettingsCommand(chatId);
          } else if (text === 'ℹ️ Help') {
            await this.handleHelpCommand(chatId);
          } else if (text.startsWith('/push')) {
            const isAdmin = String(message.from?.id) === String(process.env.ADMIN_USER_ID || '');
            if (!isAdmin) {
              await this.sendMessage(chatId, '⛔️ Unauthorized. Admin only.');
            } else {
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
                  
                  // Show failed users if any (first 3 for /push command to keep it shorter)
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
                    
                    report += `❌ *Failed Users (first 3):*\n`;
                    uniqueFailedUsers.slice(0, 3).forEach((user, index) => {
                      const displayName = user.username !== 'N/A' ? `@${user.username}` : user.name;
                      report += `${index + 1}. ${displayName}\n`;
                    });
                    
                    if (uniqueFailedUsers.length > 3) {
                      report += `... and ${uniqueFailedUsers.length - 3} more\n`;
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
            }
          } else if (text === '/csx_curl') {
            await this.handleCSXCurlCommand(chatId);
          } else if (text.startsWith('/admin')) {
            await this.handleAdminCommand(chatId, message.from);
          } else if (text.startsWith('/subscribe')) {
            try {
              await db.setSubscription(message.from.id, true);
              await this.sendMessage(chatId, '✅ You are subscribed to daily updates.');
            } catch (e) {
              await this.sendMessage(chatId, '❌ Failed to subscribe. Please try again later.');
            }
          } else if (text.startsWith('/unsubscribe')) {
            try {
              await db.setSubscription(message.from.id, false);
              await this.sendMessage(chatId, '🛑 You are unsubscribed from daily updates.');
            } catch (e) {
              await this.sendMessage(chatId, '❌ Failed to unsubscribe. Please try again later.');
            }
          } else if (text === '/start') {
            this.handleStartCommand(chatId);
          } else if (text === '/health') {
            this.handleHealthCommand(chatId);
          } else if (text === '/stats' || text === '📊 Stats') {
            this.handleStatsCommand(chatId);
          } else if (text.startsWith('/update')) {
            // Refresh caches and show menu
            Object.keys(this.cache).forEach(key => { this.cache[key].timestamp = 0; });
            await this.sendMessage(chatId, '🔄 Cache refreshed. Showing updated menu...');
            await this.handleStartCommand(chatId);
          } else if (text.startsWith('/geography')) {
            await this.sendMessage(chatId, '🗺️ Geography data is not available yet. Try AQI or Weather for location-specific info.', this.getMainMenuKeyboard());
          } else if (text === '/test_mef') {
            this.handleTestMEFCommand(chatId);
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

  // NEW: Test command to diagnose MEF API issues
  async handleTestMEFCommand(chatId) {
    await this.sendMessage(chatId, '🔍 Testing MEF API connectivity...\n\nPlease check the console logs for detailed diagnostic information.');
    
    const endpoints = [
      { name: 'AQI', endpoint: '/realtime-api/aqi', key: 'aqi' },
      { name: 'Weather', endpoint: '/realtime-api/weather', key: 'weather' },
      { name: 'UV Index', endpoint: '/realtime-api/uv', key: 'uv' },
      { name: 'Exchange Rate', endpoint: '/realtime-api/exchange-rate', key: 'exchange' },
      { name: 'CSX Index', endpoint: '/realtime-api/csx-index', key: 'csxIndex' },
      { name: 'CSX Summary', endpoint: '/realtime-api/csx-summary', key: 'csxSummary' }
    ];

    let results = '📊 **MEF API Test Results**\n\n';
    let successCount = 0;
    let failCount = 0;

    for (const test of endpoints) {
      try {
        this.log('TEST_START', `Testing ${test.name} API`);
        const data = await this.fetchMefData(test.endpoint, test.key, true);
        
        let info = '';
        if (Array.isArray(data)) {
          info = `${data.length} records`;
        } else if (data && typeof data === 'object') {
          info = `${Object.keys(data).length} fields`;
        } else {
          info = typeof data;
        }
        
        results += `✅ **${test.name}**: SUCCESS (${info})\n`;
        successCount++;
        this.log('TEST_SUCCESS', `${test.name} API test passed`);
        
      } catch (error) {
        results += `❌ **${test.name}**: FAILED (${error.message.substring(0, 100)}...)\n`;
        failCount++;
        this.log('TEST_FAILED', `${test.name} API test failed`, error.message);
      }
    }

    results += `\n📊 **Summary**: ${successCount} success, ${failCount} failures`;
    
    if (failCount === 0) {
      results += '\n\n🎉 All MEF APIs are working correctly!';
    } else {
      results += '\n\n⚠️ Some APIs failed. Check console logs for detailed error information.';
    }

    await this.sendMessage(chatId, results);
  }

  async handleAQICommand(chatId, isRefresh = false) {
    this.log('COMMAND', isRefresh ? 'Refreshing AQI data' : 'AQI request');
    
    try {
      // Show typing action
      await this.sendChatAction(chatId, 'typing');
      
      // Fetch fresh data if refresh requested, otherwise use cache
      const aqiData = await this.fetchMefData('/realtime-api/aqi', 'aqi', isRefresh);
      
      // Accept either array or object with list/data properties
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
      
      // Helper to pick a comparable severity metric when AQI is missing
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

      // Sort worst first by chosen metric
      const sortedData = [...list].sort((a, b) => severityMetric(b) - severityMetric(a));
      
      // Get current time for the update timestamp
      const now = new Date();
      const updateTime = now.toLocaleString('en-US', { 
        timeZone: 'Asia/Phnom_Penh',
        hour12: true,
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
      
      // Create message with top 5 worst AQI locations
      let message = '🌬️ *AIR QUALITY INDEX - CAMBODIA*\n\n';
      message += '🏙️ *Top 5 Locations*\n\n';
      
      // Category helpers
      const fromEPAIndex = (idx) => {
        switch (Number(idx)) {
          case 1: return { label: 'Good', emoji: '🟢' };
          case 2: return { label: 'Moderate', emoji: '🟡' };
          case 3: return { label: 'Unhealthy for Sensitive Groups', emoji: '🟠' };
          case 4: return { label: 'Unhealthy', emoji: '🟠' };
          case 5: return { label: 'Very Unhealthy', emoji: '🟣' };
          case 6: return { label: 'Hazardous', emoji: '🔴' };
          default: return { label: 'Unknown', emoji: '⚪' };
        }
      };

      const fromAQI = (aqi) => {
        const v = Number(aqi);
        if (!Number.isFinite(v)) return { label: 'Unknown', emoji: '⚪' };
        if (v <= 50) return { label: 'Good', emoji: '🟢' };
        if (v <= 100) return { label: 'Moderate', emoji: '🟡' };
        if (v <= 150) return { label: 'Unhealthy for Sensitive Groups', emoji: '🟠' };
        if (v <= 200) return { label: 'Unhealthy', emoji: '🟠' };
        if (v <= 300) return { label: 'Very Unhealthy', emoji: '🟣' };
        return { label: 'Hazardous', emoji: '🔴' };
      };

      const fromPM25 = (pm25) => {
        const v = Number(pm25);
        if (!Number.isFinite(v)) return { label: 'Unknown', emoji: '⚪' };
        if (v <= 12) return { label: 'Good', emoji: '🟢' };
        if (v <= 35.4) return { label: 'Moderate', emoji: '🟡' };
        if (v <= 55.4) return { label: 'Unhealthy for Sensitive Groups', emoji: '🟠' };
        if (v <= 150.4) return { label: 'Unhealthy', emoji: '🟠' };
        if (v <= 250.4) return { label: 'Very Unhealthy', emoji: '🟣' };
        return { label: 'Hazardous', emoji: '🔴' };
      };

      sortedData.slice(0, 5).forEach((data, index) => {
        const location = data.name || `Location ${index + 1}`;
        const aqiVal = data.aqi;
        const pm25Val = data.pm2_5;
        const epaIdx = data.us_epa_index;
        let category, primaryLine;

        if (aqiVal != null) {
          category = fromAQI(aqiVal);
          primaryLine = `📊 AQI: *${Number(aqiVal)}* (${category.label})`;
        } else if (Number.isFinite(Number(pm25Val))) {
          category = fromPM25(pm25Val);
          primaryLine = `🧪 PM2.5: *${Number(pm25Val).toFixed(1)} µg/m³* (${category.label})`;
        } else if (epaIdx != null) {
          category = fromEPAIndex(epaIdx);
          primaryLine = `📊 US EPA Index: *${epaIdx}* (${category.label})`;
        } else {
          category = { label: 'Unknown', emoji: '⚪' };
          primaryLine = `📊 AQI: *N/A* (${category.label})`;
        }

        message += `*${index + 1}. ${location}*\n`;
        message += `   ${category.emoji} ${category.label}\n`;
        message += `   ${primaryLine}\n\n`;
      });
      
      // Add refresh button
      const keyboard = {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🔄 Refresh Data', callback_data: 'refresh_aqi' }],
            [{ text: '📊 View All Locations', callback_data: 'view_all_aqi' }],
            [{ text: '🏠 Main Menu', callback_data: 'main_menu' }]
          ]
        }
      };
      
      message += `\n📅 *Updated:* ${updateTime} (ICT)\n`;
      message += `📍 *Source:* MEF Cambodia Real-time API`;
      
      this.sendMessage(chatId, message, keyboard);
      this.log('COMMAND_SUCCESS', 'AQI response sent', { 
        locations: list.length,
        isRefresh 
      });
      
    } catch (error) {
      this.log('AQI_ERROR', error.message);
      this.sendMessage(chatId, 
        '❌ *Unable to fetch AQI data*\n\n' +
        'The MEF API might be temporarily unavailable. Please try again in a few minutes.\n\n' +
        'If the problem persists, you can check back later or contact support.',
        this.getMainMenuKeyboard()
      );
    }
  }

  async handleAllAQICommand(chatId) {
    this.log('COMMAND', 'AQI all provinces request');
    try {
      await this.sendChatAction(chatId, 'typing');
      const aqiData = await this.fetchMefData('/realtime-api/aqi', 'aqi');
      const list = Array.isArray(aqiData)
        ? aqiData
        : Array.isArray(aqiData?.data)
          ? aqiData.data
          : Array.isArray(aqiData?.list)
            ? aqiData.list
            : null;
      if (!list || list.length === 0) throw new Error('No AQI data');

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
        if (v <= 150) return { label: 'Unhealthy for Sensitive Groups', emoji: '🟠' };
        if (v <= 200) return { label: 'Unhealthy', emoji: '🟠' };
        if (v <= 300) return { label: 'Very Unhealthy', emoji: '🟣' };
        return { label: 'Hazardous', emoji: '🔴' };
      };

      const fromPM25 = (pm25) => {
        const v = Number(pm25);
        if (!Number.isFinite(v)) return { label: 'Unknown', emoji: '⚪' };
        if (v <= 12) return { label: 'Good', emoji: '🟢' };
        if (v <= 35.4) return { label: 'Moderate', emoji: '🟡' };
        if (v <= 55.4) return { label: 'Unhealthy for Sensitive Groups', emoji: '🟠' };
        if (v <= 150.4) return { label: 'Unhealthy', emoji: '🟠' };
        if (v <= 250.4) return { label: 'Very Unhealthy', emoji: '🟣' };
        return { label: 'Hazardous', emoji: '🔴' };
      };

      const header = '🌬️ AIR QUALITY — All Provinces\n\n';
      let message = header;
      const sorted = [...list].sort((a, b) => severityMetric(b) - severityMetric(a));
      sorted.forEach((d, i) => {
        const name = d.name || `Location ${i + 1}`;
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
        message += `${i + 1}. ${name} — ${cat.emoji} ${cat.label} | ${primary}\n`;
      });

      // Chunk if too long
      const MAX = 3800;
      if (message.length <= MAX) {
        await this.sendMessage(chatId, message, { inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] });
      } else {
        const parts = [];
        for (let i = 0; i < message.length; i += MAX) {
          parts.push(message.slice(i, i + MAX));
        }
        for (const part of parts) {
          await this.sendMessage(chatId, part);
          await new Promise(r => setTimeout(r, 100));
        }
        await this.sendMessage(chatId, '🏁 End of list', { inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] });
      }
      this.log('COMMAND_SUCCESS', 'AQI all provinces sent', { count: list.length });
    } catch (error) {
      this.log('AQI_ALL_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to fetch AQI list. Please try again later.');
    }
  }

  async handleWeatherCommand(chatId, isRefresh = false) {
    this.log('COMMAND', isRefresh ? 'Refreshing weather data' : 'Weather request');
    try {
      const weatherData = await this.fetchMefData('/realtime-api/weather', 'weather', isRefresh);
      const list = Array.isArray(weatherData?.data) ? weatherData.data : Array.isArray(weatherData) ? weatherData : [];
      if (!list.length) throw new Error('No weather data received');

      let message = '🌤️ WEATHER — All 25 provinces\n\n';
      let latestTs = 0;
      list.forEach((data, index) => {
        const location = data.name || `Location ${index + 1}`;
        const tempC = data.temp_c ?? data.temperature_celsius ?? null;
        const tempF = data.temp_f ?? data.temperature_fahrenheit ?? null;
        const wind = data.wind_kph ?? data.wind_speed ?? null;
        const humidity = data.humidity ?? null;
        const condition = data.condition?.text ?? data.condition ?? null;

        message += `🌡️ ${index + 1}. ${location}\n`;
        if (tempC != null) message += `   🌡️ ${Number(tempC).toFixed(1)}°C${tempF != null ? ` (${Number(tempF).toFixed(1)}°F)` : ''}\n`;
        if (wind != null) message += `   💨 Wind: ${Number(wind).toLocaleString()} km/h\n`;
        if (humidity != null) message += `   💧 Humidity: ${Number(humidity).toLocaleString()}%\n`;
        if (condition != null) message += `   ☁️ ${String(condition)}\n`;
        message += '\n';

        const tsRaw = data.updated_at || data.last_updated || data.created_at || null;
        if (tsRaw) {
          const ts = new Date(tsRaw).getTime();
          if (!isNaN(ts)) latestTs = Math.max(latestTs, ts);
        }
      });

      const updated = latestTs ? new Date(latestTs) : new Date();
      message += `📌 Source: Data Portal (Realtime)\n` +
                 `🕒 Updated: ${updated.toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}`;

      const MAX = 3800;
      if (message.length <= MAX) {
        await this.sendMessage(chatId, message, { inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] });
      } else {
        for (let i = 0; i < message.length; i += MAX) {
          await this.sendMessage(chatId, message.slice(i, i + MAX));
          await new Promise(r => setTimeout(r, 100));
        }
      }
      this.log('COMMAND_SUCCESS', 'Weather response sent');
    } catch (error) {
      this.log('WEATHER_ERROR', error.message);
      this.sendMessage(chatId, '❌ Unable to fetch weather data. Please try again later.');
    }
  }

  async handleExchangeCommand(chatId) {
    try {
      this.log('COMMAND', 'Exchange rate request');
      const data = await this.fetchMefData('/realtime-api/exchange-rate', 'exchange');
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
      if (!list.length) throw new Error('No exchange rate data received');

      const toValue = (obj) => obj?.average ?? obj?.rate ?? obj?.value ?? null;
      const toBuy = (obj) => obj?.buy ?? null;
      const toSell = (obj) => obj?.sell ?? null;

      const header = '💱 EXCHANGE RATES — All currencies (KHR)\n\n';
      let message = header;
      let latestTs = 0;

      list.forEach((r, i) => {
        const code = r.currency || r.currency_id || r.code || `CUR${i + 1}`;
        const avg = toValue(r);
        const buy = toBuy(r);
        const sell = toSell(r);
        const lineParts = [];
        if (avg != null) lineParts.push(`${Number(avg).toLocaleString()} ៛`);
        if (buy != null || sell != null) {
          const bs = [buy != null ? `buy ${Number(buy).toLocaleString()}` : null, sell != null ? `sell ${Number(sell).toLocaleString()}` : null].filter(Boolean).join(' | ');
          if (bs) lineParts.push(`(${bs})`);
        }
        const display = lineParts.length ? lineParts.join(' ') : 'N/A';
        message += `• ${code}: ${display}\n`;

        const tsRaw = r.updated_at || r.created_at || r.last_updated || null;
        if (tsRaw) {
          const ts = new Date(tsRaw).getTime();
          if (!isNaN(ts)) latestTs = Math.max(latestTs, ts);
        }
      });

      const updated = latestTs ? new Date(latestTs) : new Date();
      message += `\n📌 Source: Data Portal (Realtime)\n` +
                 `🕒 Updated: ${updated.toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}`;

      const MAX = 3800;
      if (message.length <= MAX) {
        await this.sendMessage(chatId, message, { inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] });
      } else {
        for (let i = 0; i < message.length; i += MAX) {
          await this.sendMessage(chatId, message.slice(i, i + MAX));
          await new Promise(r => setTimeout(r, 100));
        }
      }
      this.log('COMMAND_SUCCESS', 'Exchange rate response sent', { count: list.length });
    } catch (error) {
      this.log('EXCHANGE_ERROR', error.message);
      this.sendMessage(chatId, '❌ Unable to fetch exchange rates. Please try again later.');
    }
  }

  // UV Index Categories (WHO Guidelines)
  getUVCategory(uvIndex) {
    const uv = Number(uvIndex);
    if (uv <= 2) return { level: 'Low', emoji: '🟢', color: 'green', risk: 'Low' };
    if (uv <= 5) return { level: 'Moderate', emoji: '🟡', color: 'yellow', risk: 'Moderate' };
    if (uv <= 7) return { level: 'High', emoji: '🟠', color: 'orange', risk: 'High' };
    if (uv <= 10) return { level: 'Very High', emoji: '🔴', color: 'red', risk: 'Very High' };
    return { level: 'Extreme', emoji: '🟣', color: 'purple', risk: 'Extreme' };
  }

  async handleUVTipsCommand(chatId) {
    try {
      let message = '☀️ *UV PROTECTION GUIDE*\n\n';
      message += '*WHO UV Index Categories:*\n\n';
      
      message += '🟢 *Low (0-2)*\n';
      message += '• Minimal protection needed\n';
      message += '• Wear sunglasses on bright days\n';
      message += '• Use SPF 30+ if you burn easily\n\n';
      
      message += '🟡 *Moderate (3-5)*\n';
      message += '• Wear sunscreen SPF 30+\n';
      message += '• Seek shade during midday\n';
      message += '• Wear protective clothing\n';
      message += '• Wear wide-brimmed hat\n\n';
      
      message += '🟠 *High (6-7)*\n';
      message += '• ⚠️ Reduce sun exposure 10am-4pm\n';
      message += '• Wear sunscreen SPF 30+ every 2 hours\n';
      message += '• Wear hat and UV-blocking sunglasses\n';
      message += '• Seek shade whenever possible\n\n';
      
      message += '🔴 *Very High (8-10)*\n';
      message += '• ⚠️⚠️ Minimize sun exposure 10am-4pm\n';
      message += '• Essential: Sunscreen, hat, sunglasses\n';
      message += '• Wear protective clothing\n';
      message += '• Stay in shade as much as possible\n\n';
      
      message += '🟣 *Extreme (11+)*\n';
      message += '• 🚨 AVOID sun exposure 10am-4pm\n';
      message += '• Stay indoors if possible\n';
      message += '• Full protection required if outdoors\n';
      message += '• White surfaces reflect UV and increase exposure\n\n';
      
      message += '*General Tips:*\n';
      message += '• Apply sunscreen 15-30 minutes before going outside\n';
      message += '• Reapply every 2 hours, or after swimming/sweating\n';
      message += '• UV rays can penetrate clouds\n';
      message += '• Water, sand, and snow reflect UV rays\n';
      message += '• Protect children - their skin is more sensitive\n\n';
      
      message += '📌 Source: World Health Organization (WHO)';

      await this.sendMessage(chatId, message, { 
        parse_mode: 'Markdown',
        reply_markup: { 
          inline_keyboard: [
            [{ text: '☀️ Check Current UV', callback_data: 'refresh_uv' }],
            [{ text: '🏠 Main Menu', callback_data: 'main_menu' }]
          ] 
        }
      });

      this.log('COMMAND_SUCCESS', 'UV tips sent');
    } catch (error) {
      this.log('UV_TIPS_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to display UV tips. Please try again later.');
    }
  }

  async handleUVCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', isRefresh ? 'Refreshing UV data' : 'UV Index request');
      await this.sendChatAction(chatId, 'typing');

      const uvData = await this.fetchMefData('/realtime-api/uv', 'uv', isRefresh);
      const list = Array.isArray(uvData?.data) ? uvData.data : Array.isArray(uvData) ? uvData : [];
      if (!list.length) throw new Error('No UV data received');

      const sorted = [...list].sort((a, b) => (Number(b.uv ?? 0)) - (Number(a.uv ?? 0)));
      const updateTime = (sorted[0]?.last_updated || sorted[0]?.created_at || new Date().toISOString());

      // Find highest UV
      const highest = sorted[0];
      const highestUV = Number(highest.uv ?? 0);
      const highestCategory = this.getUVCategory(highestUV);

      let message = '☀️ *UV INDEX — Cambodia*\n\n';
      message += `🔝 *Highest:* ${highest.name || 'Unknown'}\n`;
      message += `${highestCategory.emoji} *UV ${highestUV.toFixed(1)}* — ${highestCategory.level} Risk\n\n`;
      message += '📍 *All Provinces:*\n';
      
      sorted.forEach((loc, i) => {
        const uv = loc.uv != null ? Number(loc.uv).toFixed(1) : 'N/A';
        const category = this.getUVCategory(uv);
        message += `${i + 1}. ${loc.name || 'Unknown'} — ${category.emoji} UV ${uv}\n`;
      });

      message += '\n💡 *UV Protection Guide:*\n';
      if (highestUV <= 2) {
        message += '• Minimal protection needed\n';
        message += '• Wear sunglasses on bright days\n';
      } else if (highestUV <= 5) {
        message += '• Wear sunscreen SPF 30+\n';
        message += '• Seek shade during midday\n';
        message += '• Wear protective clothing\n';
      } else if (highestUV <= 7) {
        message += '• ⚠️ Reduce sun exposure 10am-4pm\n';
        message += '• Wear sunscreen SPF 30+ every 2 hours\n';
        message += '• Wear hat and UV-blocking sunglasses\n';
      } else if (highestUV <= 10) {
        message += '• ⚠️⚠️ Minimize sun exposure 10am-4pm\n';
        message += '• Essential: Sunscreen, hat, sunglasses\n';
        message += '• Seek shade whenever possible\n';
      } else {
        message += '• 🚨 AVOID sun exposure 10am-4pm\n';
        message += '• Stay indoors if possible\n';
        message += '• Full protection if outdoors required\n';
      }

      message += `\n📌 Source: Data Portal (Realtime)\n`;
      message += `🕒 Updated: ${new Date(updateTime).toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}`;

      await this.sendMessage(chatId, message, { 
        parse_mode: 'Markdown',
        reply_markup: { 
          inline_keyboard: [
            [{ text: '🔄 Refresh', callback_data: 'refresh_uv' }],
            [{ text: 'ℹ️ UV Protection Tips', callback_data: 'uv_tips' }],
            [{ text: '🏠 Main Menu', callback_data: 'main_menu' }]
          ] 
        }
      });

      this.log('COMMAND_SUCCESS', 'UV response sent', { count: list.length, highest: highestUV });
    } catch (error) {
      this.log('UV_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to fetch UV index. Please try again later.');
    }
  }

  async handleCSXIndexCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', isRefresh ? 'Refreshing CSX Index' : 'CSX Index request');
      await this.sendChatAction(chatId, 'typing');
      let indexData;
      try {
        indexData = await this.fetchMefData('/realtime-api/csx-index', 'csxIndex', isRefresh);
      } catch (e) {
        const csvUrl = process.env.MEF_CSV_CSX_INDEX_URL;
        if (csvUrl) {
          this.log('FALLBACK', 'Realtime CSX Index failed, trying CSV', { csvUrl });
          const records = await this.fetchCsvData(csvUrl, 'csx_index_csv', isRefresh);
          indexData = Array.isArray(records) ? records[0] : records;
        } else {
          throw e;
        }
      }
      const payload = Array.isArray(indexData) ? indexData[0] : (indexData?.data || indexData);
      if (!payload || payload.value == null) {
        throw new Error('No CSX index data');
      }

      const message = `📈 **CSX INDEX (Realtime)**\n\n` +
                      `Index: ${Number(payload.value).toLocaleString()}\n` +
                      `Change: ${payload.change ?? 'N/A'} (${payload.change_percent ?? 'N/A'}%) ${payload.change_up_down ?? ''}\n` +
                      `Open: ${payload.opening ?? 'N/A'} | High: ${payload.high ?? 'N/A'} | Low: ${payload.low ?? 'N/A'}\n` +
                      `Time: ${payload.index_time ?? 'N/A'} | Date: ${payload.date ?? 'N/A'}\n\n` +
                      `📌 **Source:** MEF Cambodia (CSX)`;

      this.sendMessage(chatId, message);
      this.log('COMMAND_SUCCESS', 'CSX index response sent');
    } catch (error) {
      this.log('CSX_INDEX_ERROR', error.message);
      this.sendMessage(chatId, '❌ Unable to fetch CSX index. Please try again later.');
    }
  }

  async handleCSXSummaryCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', isRefresh ? 'Refreshing CSX Summary' : 'CSX Summary request');
      await this.sendChatAction(chatId, 'typing');
      let summaryData;
      try {
        summaryData = await this.fetchMefData('/realtime-api/csx-summary', 'csxSummary', isRefresh);
      } catch (e) {
        const csvUrl = process.env.MEF_CSV_CSX_SUMMARY_URL;
        if (csvUrl) {
          this.log('FALLBACK', 'Realtime CSX Summary failed, trying CSV', { csvUrl });
          summaryData = await this.fetchCsvData(csvUrl, 'csx_summary_csv', isRefresh);
        } else {
          throw e;
        }
      }
      const list = Array.isArray(summaryData?.data) ? summaryData.data : Array.isArray(summaryData) ? summaryData : [];
      if (!list.length) throw new Error('No CSX summary data');

      const sorted = [...list].sort((a, b) => {
        const aVal = Number(String(a.value || '0').replace(/,/g, ''));
        const bVal = Number(String(b.value || '0').replace(/,/g, ''));
        return bVal - aVal;
      });

      let message = `📊 CSX TRADE SUMMARY — All tickers\n\n`;
      sorted.forEach((item) => {
        const change = item.change_up_down === 'up' ? '📈' : item.change_up_down === 'down' ? '📉' : '➖';
        message += `${item.stock || item.name}: Close ${item.close || 'N/A'} (${change} ${item.change ?? 'N/A'}) | Vol ${item.volume || 'N/A'} | Val ${item.value || 'N/A'}\n`;
      });

      message += `\n📌 Source: Data Portal (CSX)`;

      const MAX = 3800;
      if (message.length <= MAX) {
        await this.sendMessage(chatId, message, { inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] });
      } else {
        for (let i = 0; i < message.length; i += MAX) {
          await this.sendMessage(chatId, message.slice(i, i + MAX));
          await new Promise(r => setTimeout(r, 100));
        }
      }
      this.log('COMMAND_SUCCESS', 'CSX summary response sent', { count: list.length });
    } catch (error) {
      this.log('CSX_SUMMARY_ERROR', error.message);
      this.sendMessage(chatId, '❌ Unable to fetch CSX summary. Please try again later.');
    }
  }

  async handleGDPCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', isRefresh ? 'Refreshing GDP data' : 'GDP statistics request');
      
      // Show typing action
      await this.sendChatAction(chatId, 'typing');
      
      // Fetch GDP data from MEF API
      const gdpData = await this.fetchMefData('/economic/gdp', 'gdp', isRefresh);
      
      if (!gdpData || !gdpData.latest) {
        throw new Error('No GDP data received');
      }
      
      const latest = gdpData.latest;
      const now = new Date();
      const updateTime = now.toLocaleString('en-US', { 
        timeZone: 'Asia/Phnom_Penh',
        hour12: true,
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
      
      let message = `📊 **GDP STATISTICS - CAMBODIA**\n\n` +
                   `📅 **Year:** ${latest.year || 'N/A'}\n` +
                   `💰 **GDP:** $${(latest.value / 1e9).toFixed(2)} Billion USD\n` +
                   `📈 **Growth Rate:** ${latest.growth_rate || 'N/A'}% (annual)\n` +
                   `👤 **GDP per Capita:** $${latest.per_capita?.toLocaleString() || 'N/A'} USD\n\n`;
      
      // Add historical data if available
      if (gdpData.historical && gdpData.historical.length > 0) {
        message += `📈 **Historical Growth (Last 5 Years):**\n`;
        gdpData.historical.slice(0, 5).forEach(yearData => {
          const trend = yearData.growth_rate > 0 ? '📈' : yearData.growth_rate < 0 ? '📉' : '➖';
          message += `• ${yearData.year}: ${yearData.growth_rate}% ${trend}\n`;
        });
        message += '\n';
      }
      
      message += `🏛️ **Sector Contribution:**\n` +
                `• Industry: ${latest.sector_contribution?.industry || 'N/A'}%\n` +
                `• Services: ${latest.sector_contribution?.services || 'N/A'}%\n` +
                `• Agriculture: ${latest.sector_contribution?.agriculture || 'N/A'}%\n\n` +
                `🔄 **Source:** MEF Cambodia\n` +
                `📅 **Updated:** ${updateTime} (ICT)`;
      
      this.sendMessage(chatId, message);
      this.log('COMMAND_SUCCESS', 'GDP statistics sent');
      
    } catch (error) {
      this.log('GDP_ERROR', error.message);
      this.sendMessage(
        chatId,
        '❌ Unable to fetch GDP data. Please try again later.',
        { inline_keyboard: [[{ text: '🔄 Retry', callback_data: 'refresh_gdp' }],[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] }
      );
    }
  }

  async handleEconomicCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', isRefresh ? 'Refreshing economic data' : 'Economic statistics request');
      
      // Show typing action
      await this.sendChatAction(chatId, 'typing');
      
      // Fetch economic data from MEF API
      const economicData = await this.fetchMefData('/economic/indicators', 'economic', isRefresh);
      
      if (!economicData) {
        throw new Error('No economic data received');
      }
      
      const now = new Date();
      const updateTime = now.toLocaleString('en-US', { 
        timeZone: 'Asia/Phnom_Penh',
        hour12: true,
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
      
      let message = `📊 **ECONOMIC INDICATORS - CAMBODIA**\n\n` +
                   `🏛️ **Key Economic Indicators**\n\n` +
                   `💰 **Monetary (${economicData.monetary?.date || 'Latest'})**\n`;
      
      // Add monetary indicators
      if (economicData.monetary) {
        message += `• Inflation Rate: ${economicData.monetary.inflation_rate || 'N/A'}%\n` +
                  `• Policy Rate: ${economicData.monetary.policy_rate || 'N/A'}%\n` +
                  `• Exchange Rate: ${economicData.monetary.exchange_rate?.toLocaleString() || 'N/A'} ៛/USD\n\n`;
      }
      
      // Add trade indicators
      if (economicData.trade) {
        message += `🌍 **Trade (${economicData.trade.period || 'Latest'})**\n` +
                  `• Exports: $${(economicData.trade.exports / 1e9).toFixed(2)}B\n` +
                  `• Imports: $${(economicData.trade.imports / 1e9).toFixed(2)}B\n` +
                  `• Balance: $${(economicData.trade.balance / 1e9).toFixed(2)}B\n\n`;
      }
      
      // Add sector indicators
      if (economicData.sectors) {
        message += `🏗️ **Sector Growth (Annual %)**\n`;
        Object.entries(economicData.sectors).forEach(([sector, data]) => {
          if (sector !== 'date') {
            const trend = data.growth > 0 ? '📈' : data.growth < 0 ? '📉' : '➖';
            message += `• ${sector}: ${data.growth}% ${trend}`;
            if (data.contribution) message += ` (${data.contribution}% of GDP)`;
            message += '\n';
          }
        });
        message += '\n';
      }
      
      // Add employment data if available
      if (economicData.employment) {
        message += `👥 **Employment**\n` +
                  `• Unemployment Rate: ${economicData.employment.unemployment_rate || 'N/A'}%\n` +
                  `• Labor Force: ${economicData.employment.labor_force ? (economicData.employment.labor_force / 1e6).toFixed(1) + 'M' : 'N/A'}\n\n`;
      }
      
      message += `📌 **Next Economic Release:** ${economicData.next_release || 'TBA'}\n\n` +
                `🔄 **Source:** MEF Cambodia\n` +
                `📅 **Updated:** ${updateTime} (ICT)`;
      
      this.sendMessage(chatId, message);
      this.log('COMMAND_SUCCESS', 'Economic statistics sent');
      
    } catch (error) {
      this.log('ECONOMIC_ERROR', error.message);
      this.sendMessage(
        chatId,
        '❌ Unable to fetch economic data. Please try again later.',
        { inline_keyboard: [[{ text: '🔄 Retry', callback_data: 'refresh_economic' }],[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] }
      );
    }
  }

  getMainMenuKeyboard() {
    return {
      reply_markup: {
        resize_keyboard: true,
        one_time_keyboard: false,
        keyboard: [
          [{ text: '🌤️ Weather' }, { text: '🌬️ Air Quality' }],
          [{ text: '☀️ UV Index' }, { text: '💱 Exchange Rates' }],
          [{ text: '📈 CSX Summary' }, { text: '⚙️ Settings' }],
          [{ text: 'ℹ️ Help' }]
        ]
      }
    };
  }

  handleStartCommand(chatId) {
    const message = '🤖 **Data Portal Bot**\n\n' +
                   '📋 **Select an option below or type a command:**\n\n' +
                   '• 🌤️ Weather - Current conditions\n' +
                   '• 🌬️ Air Quality - AQI data\n' +
                   '• ☀️ UV Index - UV radiation levels\n' +
                   '• 💱 Exchange Rates - Currency rates\n' +
                   '• 📈 CSX Summary - Stock market summary\n\n' +
                   '⚡ *Real-time Data* | 🔄 *Auto-updating*';
    
    this.sendMessage(chatId, message, this.getMainMenuKeyboard());
    this.log('COMMAND_SUCCESS', 'Start menu sent');
  }

  async handleHelpCommand(chatId) {
    const message = 'ℹ️ **Data Portal Bot - Help**\n\n' +
                   '**Available Commands:**\n' +
                   '• /start - Main menu\n' +
                   '• /aqi - Air Quality Index\n' +
                   '• /weather - Weather data\n' +
                   '• /uv - UV Index\n' +
                   '• /exchange - Exchange rates\n' +
                   '• /csx_index - CSX Index\n' +
                   '• /csx_summary - CSX Summary\n' +
                   '• /stats - Bot statistics\n' +
                   '• /health - Bot health status\n\n' +
                   '**Features:**\n' +
                   '• Real-time data from Data Portal\n' +
                   '• Auto-updating information\n' +
                   '• Interactive buttons\n' +
                   '• Data caching for performance\n\n' +
                   '📌 Data source: Data Portal Realtime API';
    
    await this.sendMessage(chatId, message, this.getMainMenuKeyboard());
    this.log('COMMAND_SUCCESS', 'Help sent');
  }

  async handleSettingsCommand(chatId) {
    const message = '⚙️ **Settings**\n\n' +
                   'Settings features coming soon!\n\n' +
                   'Planned features:\n' +
                   '• Language preferences\n' +
                   '• Notification settings\n' +
                   '• Data refresh intervals\n' +
                   '• Favorite locations\n\n' +
                   'For now, use /subscribe or /unsubscribe for daily updates.';
    
    await this.sendMessage(chatId, message, this.getMainMenuKeyboard());
    this.log('COMMAND_SUCCESS', 'Settings sent');
  }

  handleHealthCommand(chatId) {
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    const memoryUsage = process.memoryUsage();
    const memoryMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);
    
    const message = `📊 **BOT HEALTH STATUS**\n\n` +
                   `✅ **Status:** Healthy\n` +
                   `⏱️ **Uptime:** ${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m ${uptime % 60}s\n` +
                   `💾 **Memory:** ${memoryMB}MB\n` +
                   `📈 **Messages:** ${this.stats.messagesProcessed}\n` +
                   `🔄 **Restarts:** ${this.stats.restarts}/${this.maxRestartAttempts}\n` +
                   `❌ **API Errors:** ${this.stats.apiErrors}\n` +
                   `🌐 **Webhook Calls:** ${this.stats.webhookCalls}`;
    
    this.sendMessage(chatId, message);
    this.log('COMMAND_SUCCESS', 'Health status sent');
  }

  handleStatsCommand(chatId) {
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    
    const message = `📈 **BOT STATISTICS**\n\n` +
                   `⏱️ **Runtime:** ${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m\n` +
                   `📨 **Messages Processed:** ${this.stats.messagesProcessed}\n` +
                   `🔄 **Restart Attempts:** ${this.stats.restarts}\n` +
                   `❌ **API Errors:** ${this.stats.apiErrors}\n` +
                   `🌐 **Webhook Calls:** ${this.stats.webhookCalls}\n` +
                   `📊 **Average Messages/min:** ${this.stats.messagesProcessed / (uptime / 60) || 0}\n\n` +
                   `🕒 **Started:** ${new Date(this.startTime).toLocaleString()}\n` +
                   `🔧 **Last Error:** ${this.stats.lastError || 'None'}\n` +
                   `🌐 **Mode:** Webhook`;
    
    this.sendMessage(chatId, message);
    this.log('COMMAND_SUCCESS', 'Statistics sent');
  }

  // Helper: show curl examples for CSX endpoints
  handleCSXCurlCommand(chatId) {
    const message = [
      '🧪 CSX API curl examples:',
      '',
      'curl -X GET "https://data.mef.gov.kh/api/v1/realtime-api/csx-index" -H "accept: application/json"',
      'curl -X GET "https://data.mef.gov.kh/api/v1/realtime-api/csx-summary" -H "accept: application/json"'
    ].join('\n');
    this.sendMessage(chatId, message, this.getMainMenuKeyboard());
  }

  sendMessage(chatId, text, keyboard = null) {
    const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
    
    const messageData = {
      chat_id: chatId,
      text: text,
      parse_mode: 'Markdown'
    };
    
    if (keyboard) {
      // Accept either a full reply_markup block or a bare inline keyboard object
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

  // --- Daily Broadcast Scheduling & Composition ---
  msUntilNextICT(hourICT = 7, minuteICT = 30) {
    const nowUTC = new Date();
    const nowICT = new Date(nowUTC.getTime() + 7 * 60 * 60 * 1000);
    const targetICT = new Date(nowICT.getTime());
    targetICT.setHours(hourICT, minuteICT, 0, 0);
    if (targetICT <= nowICT) targetICT.setDate(targetICT.getDate() + 1);
    return targetICT.getTime() - nowICT.getTime();
  }

  scheduleDailyBroadcast(hourICT = 7, minuteICT = 30) {
    try {
      if (this.dailyTimer) clearTimeout(this.dailyTimer);
      const ms = this.msUntilNextICT(hourICT, minuteICT);
      this.log('SCHEDULE', `Next daily push in ${Math.round(ms / 60000)}m`, { hourICT, minuteICT });
      this.dailyTimer = setTimeout(async () => {
        try {
          await this.runDailyBroadcast();
        } catch (e) {
          this.log('BROADCAST_ERROR', e.message);
        } finally {
          this.scheduleDailyBroadcast(hourICT, minuteICT);
        }
      }, ms);
    } catch (error) {
      this.log('SCHEDULE_ERROR', error.message);
    }
  }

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
      '📌 Source: Data Portal (Realtime)'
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
      '📌 Source: Data Portal (Realtime)'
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
      '📌 Source: Data Portal (Realtime)'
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
      '📌 Source: Data Portal (Realtime)'
    ].join('\n');
  }

  // Start bot with webhook support
  async start() {
    try {
      this.log('START', 'Starting Enhanced MEF Bot with Webhook...');
      
      // Verify bot token
      const botInfo = await this.apiCall(`https://api.telegram.org/bot${this.botToken}/getMe`);
      if (!botInfo.ok) {
        throw new Error('Bot token verification failed');
      }
      
      this.log('START', `Connected as @${botInfo.result.username}`);

      // Ensure Telegram left command list is up-to-date
      await this.updateBotCommands();
      
      // Create Express app
      const app = express();
      app.use(cors());
      app.use(express.json());
      
      // Webhook endpoint
      app.post('/webhook', async (req, res) => {
        try {
          await this.handleWebhookUpdate(req.body);
          res.status(200).send('OK');
        } catch (error) {
          this.log('WEBHOOK_ERROR', error.message);
          res.status(500).send('Error');
        }
      });
      
      // Health check endpoint
      app.get('/api/health', (req, res) => {
        res.json({
          status: 'healthy',
          uptime: Date.now() - this.lastHealthCheck,
          stats: this.stats,
          timestamp: new Date().toISOString()
        });
      });

      // Debug endpoint
      app.get('/api/debug', (req, res) => {
        res.json({
          botToken: this.botToken ? 'Present' : 'Missing',
          webhookUrl: this.webhookUrl,
          isRunning: this.isRunning,
          stats: this.stats,
          cache: Object.keys(this.cache).reduce((acc, key) => {
            acc[key] = {
              hasData: !!this.cache[key].data,
              age: Date.now() - this.cache[key].timestamp
            };
            return acc;
          }, {}),
          environment: {
            NODE_ENV: process.env.NODE_ENV,
            PORT: process.env.PORT
          }
        });
      });

      // Initialize database
      await db.init();
      this.log('DATABASE', 'Database initialized successfully');

      // Schedule daily broadcast if enabled
      const enabled = process.env.DAILY_BROADCAST_ENABLED === 'true';
      const hourICT = parseInt(process.env.DAILY_BROADCAST_HOUR_ICT) || 7;
      const minuteICT = parseInt(process.env.DAILY_BROADCAST_MINUTE_ICT) || 0;
      
      if (enabled) {
        this.scheduleDailyBroadcast(hourICT, minuteICT);
      }
      
      const port = process.env.PORT || 3000;
      const server = app.listen(port, () => {
        this.log('SERVER', `Server listening on port ${port}`);
        
        // Setup webhook with Telegram or start polling
        if (this.webhookUrl) {
          this.setupWebhook(this.webhookUrl).then(success => {
            if (success) {
              this.log('READY', 'Bot is running 24/7 with webhook support');
            } else {
              this.log('WARNING', 'Webhook setup failed, falling back to polling');
              this.startPolling();
            }
          });
        } else {
          this.log('INFO', 'No webhook URL provided, starting polling mode for local development');
          this.startPolling();
        }
      });
      
      this.isRunning = true;
      
    } catch (error) {
      this.log('START_ERROR', error.message);
      process.exit(1);
    }
  }

  // Add polling functionality for local development
  async startPolling() {
    this.log('POLLING', 'Starting polling mode...');
    
    // Stop any existing polling first
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
    }
    
    // First, clear any existing webhook
    try {
      await this.clearWebhook();
    } catch (error) {
      this.log('WEBHOOK_CLEAR_ERROR', `Failed to clear webhook: ${error.message}`);
    }
    
    // Initialize update tracking
    this.lastUpdateId = 0;
    this.isPolling = false; // Prevent concurrent polling
    
    // Start polling with longer interval to reduce load
    this.pollingInterval = setInterval(async () => {
      if (!this.isPolling) {
        try {
          await this.pollUpdates();
        } catch (error) {
          this.log('POLLING_ERROR', error.message);
        }
      }
    }, 2000); // Poll every 2 seconds instead of 1
  }

  // Clear webhook to enable polling
  async clearWebhook() {
    try {
      const url = `https://api.telegram.org/bot${this.botToken}/deleteWebhook`;
      const response = await this.apiCall(url, {
        method: 'POST',
        body: {}
      });

      if (response.ok) {
        this.log('WEBHOOK_CLEAR', 'Webhook cleared successfully');
        return true;
      } else {
        throw new Error(response.description);
      }
    } catch (error) {
      this.log('WEBHOOK_CLEAR_ERROR', error.message);
      return false;
    }
  }

  async pollUpdates() {
    // Prevent concurrent polling
    if (this.isPolling) {
      return;
    }
    
    this.isPolling = true;
    
    try {
      const url = `https://api.telegram.org/bot${this.botToken}/getUpdates`;
      const response = await this.apiCall(url, {
        method: 'POST',
        body: {
          offset: this.lastUpdateId + 1,
          timeout: 10,
          allowed_updates: ['message', 'callback_query']
        }
      });

      if (response.ok && response.result && response.result.length > 0) {
        this.log('POLLING', `Received ${response.result.length} updates`);
        
        // Process updates sequentially to avoid duplicates
        for (const update of response.result) {
          try {
            // Update the lastUpdateId BEFORE processing to prevent reprocessing
            this.lastUpdateId = Math.max(this.lastUpdateId, update.update_id);
            
            // Process the update
            await this.handleWebhookUpdate(update);
            
            this.log('UPDATE_PROCESSED', `Processed update ${update.update_id}`);
          } catch (updateError) {
            this.log('UPDATE_ERROR', `Failed to process update ${update.update_id}: ${updateError.message}`);
          }
        }
      }
    } catch (error) {
      this.log('POLLING_ERROR', `Failed to poll updates: ${error.message}`);
    } finally {
      this.isPolling = false;
    }
  }

  // Stop polling and cleanup
  stopPolling() {
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
      this.isPolling = false;
      this.log('POLLING', 'Polling stopped');
    }
  }
}
// Global bot instance
const bot = new WebhookDataPortalBot();

// Start the bot
bot.start();

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\n🛑 Received SIGINT, shutting down...');
  if (bot.stopPolling) {
    bot.stopPolling();
  }
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n🛑 Received SIGTERM, shutting down...');
  if (bot.stopPolling) {
    bot.stopPolling();
  }
  process.exit(0);
});

console.log('🚀 Enhanced Data Portal Bot with Webhook Support - Initialized');