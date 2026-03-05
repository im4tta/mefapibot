const https = require('https');

// Complete MEF Bot for Vercel - All Original Features Restored (No external dependencies)
class CompleteMEFBot {
  constructor() {
    this.botToken = process.env.BOT_TOKEN;
    this.mefApiBaseUrl = process.env.MEF_API_URL || 'https://data.mef.gov.kh/api/v1';
    this.startTime = Date.now();
    
    // Cache for API responses (5 minutes TTL)
    this.cache = {
      aqi: { data: null, timestamp: 0 },
      weather: { data: null, timestamp: 0 },
      exchange: { data: null, timestamp: 0 },
      uv: { data: null, timestamp: 0 },
      csxIndex: { data: null, timestamp: 0 },
      csxSummary: { data: null, timestamp: 0 }
    };
    
    this.stats = {
      messagesProcessed: 0,
      apiErrors: 0,
      webhookCalls: 0,
      apiCalls: 0,
      cacheHits: 0
    };
  }

  log(level, message, data = null) {
    const timestamp = new Date().toISOString();
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    const logLine = `[${timestamp}] [${uptime}s] ${level}: ${message}`;
    if (data) console.log(logLine, data);
    else console.log(logLine);
  }

  // Check if user is admin
  isAdmin(userId) {
    const adminIds = (process.env.ADMIN_USER_IDS || '').split(',').map(id => id.trim()).filter(Boolean);
    return adminIds.some(id => String(id) === String(userId));
  }

  // Send chat action
  async sendChatAction(chatId, action) {
    try {
      await this.apiCall(`https://api.telegram.org/bot${this.botToken}/sendChatAction`, {
        method: 'POST',
        body: { chat_id: chatId, action }
      });
    } catch (error) {
      this.log('CHAT_ACTION_ERROR', error.message);
    }
  }

  // Make Telegram API calls using built-in https
  async apiCall(url, options = {}) {
    return new Promise((resolve, reject) => {
      const postData = options.body ? JSON.stringify(options.body) : null;
      
      const urlObj = new URL(url);
      const requestOptions = {
        hostname: urlObj.hostname,
        port: urlObj.port || 443,
        path: urlObj.pathname + urlObj.search,
        method: options.method || 'GET',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          ...options.headers
        }
      };

      if (postData) {
        requestOptions.headers['Content-Length'] = Buffer.byteLength(postData);
      }

      const req = https.request(requestOptions, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const response = JSON.parse(data);
            resolve(response);
          } catch (error) {
            reject(new Error('Failed to parse response'));
          }
        });
      });

      req.on('error', (error) => {
        this.log('API_ERROR', `Failed to call ${url}`, error.message);
        reject(error);
      });

      if (postData) {
        req.write(postData);
      }
      req.end();
    });
  }

  // MEF API data fetching with caching using built-in https
  async fetchMefData(endpoint, cacheKey, forceRefresh = false) {
    const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
    const now = Date.now();

    if (!forceRefresh && this.cache[cacheKey]?.data && (now - this.cache[cacheKey].timestamp < CACHE_TTL)) {
      this.stats.cacheHits++;
      return this.cache[cacheKey].data;
    }

    return new Promise((resolve, reject) => {
      this.stats.apiCalls++;
      
      // Try alternative approach - use different headers and handle potential blocking
      const url = new URL(endpoint, this.mefApiBaseUrl);
      const options = {
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        method: 'GET',
        headers: {
          'Accept': 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'gzip, deflate, br',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
          'Connection': 'keep-alive',
          'Upgrade-Insecure-Requests': '1',
          'Sec-Fetch-Dest': 'empty',
          'Sec-Fetch-Mode': 'cors',
          'Sec-Fetch-Site': 'cross-site'
        },
        // Handle SSL issues in serverless environment
        rejectUnauthorized: false,
        timeout: 20000
      };

      this.log('MEF_API_REQUEST', `Fetching ${url.toString()}`);

      const req = https.request(options, (res) => {
        let data = '';
        
        // Handle gzip encoding
        let stream = res;
        if (res.headers['content-encoding'] === 'gzip') {
          const zlib = require('zlib');
          stream = res.pipe(zlib.createGunzip());
        }
        
        stream.on('data', chunk => data += chunk);
        stream.on('end', () => {
          try {
            this.log('MEF_API_RESPONSE', `Status: ${res.statusCode}, Length: ${data.length}`);
            
            if (res.statusCode !== 200) {
              throw new Error(`HTTP ${res.statusCode}: ${res.statusMessage}`);
            }
            
            // Check if we got HTML instead of JSON (blocked/error page)
            if (data.trim().startsWith('<!DOCTYPE') || data.trim().startsWith('<html')) {
              this.log('MEF_API_BLOCKED', 'Received HTML instead of JSON - API might be blocking requests');
              throw new Error('API returned HTML instead of JSON - possible blocking or error page');
            }
            
            let payload;
            try {
              payload = JSON.parse(data);
            } catch (parseError) {
              this.log('MEF_API_PARSE_ERROR', `JSON parse failed: ${parseError.message}`);
              throw new Error(`Invalid JSON response: ${parseError.message}`);
            }
            
            // Unwrap { data: [...] } responses if they exist
            if (payload && typeof payload === 'object' && payload.data !== undefined) {
              payload = payload.data;
            }
            
            if (payload !== undefined && payload !== null) {
              this.cache[cacheKey] = { data: payload, timestamp: now };
              this.log('MEF_API_SUCCESS', `Successfully cached ${cacheKey}`, { 
                recordCount: Array.isArray(payload) ? payload.length : 'object'
              });
              resolve(payload);
            } else {
              throw new Error('Empty response from MEF API');
            }
          } catch (error) {
            this.stats.apiErrors++;
            this.log('MEF_API_ERROR', `Failed to fetch ${endpoint}: ${error.message}`);
            
            // Fallback to expired cache
            if (this.cache[cacheKey]?.data) {
              this.log('CACHE_FALLBACK', 'Using expired cache data');
              resolve(this.cache[cacheKey].data);
            } else {
              reject(error);
            }
          }
        });
      });

      req.on('error', (error) => {
        this.stats.apiErrors++;
        this.log('MEF_API_ERROR', `Request failed for ${endpoint}: ${error.message}`);
        
        // Fallback to expired cache
        if (this.cache[cacheKey]?.data) {
          this.log('CACHE_FALLBACK', 'Using expired cache data due to request error');
          resolve(this.cache[cacheKey].data);
        } else {
          reject(error);
        }
      });

      req.on('timeout', () => {
        req.destroy();
        const timeoutError = new Error('Request timeout');
        this.stats.apiErrors++;
        this.log('MEF_API_TIMEOUT', `Timeout fetching ${endpoint}`);
        
        // Fallback to expired cache
        if (this.cache[cacheKey]?.data) {
          this.log('CACHE_FALLBACK', 'Using expired cache data due to timeout');
          resolve(this.cache[cacheKey].data);
        } else {
          reject(timeoutError);
        }
      });

      req.end();
    });
  }

  // Handle AQI command - COMPLETE ORIGINAL FUNCTIONALITY
  async handleAQICommand(chatId, isRefresh = false) {
    this.log('COMMAND', isRefresh ? 'Refreshing AQI data' : 'AQI request');
    
    try {
      await this.sendChatAction(chatId, 'typing');
      const aqiData = await this.fetchMefData('/realtime-api/aqi', 'aqi', isRefresh);
      
      const list = Array.isArray(aqiData) ? aqiData : 
                   Array.isArray(aqiData?.data) ? aqiData.data : 
                   Array.isArray(aqiData?.list) ? aqiData.list : null;

      if (!list || list.length === 0) {
        throw new Error('No AQI data received');
      }

      // Helper to pick severity metric
      const severityMetric = (d) => {
        const aqi = Number(d.aqi);
        const pm25 = Number(d.pm2_5);
        const epa = Number(d.us_epa_index);
        const defra = Number(d.gb_defra_index);
        return Number.isFinite(aqi) ? aqi : 
               Number.isFinite(pm25) ? pm25 : 
               Number.isFinite(epa) ? epa : 
               Number.isFinite(defra) ? defra : -Infinity;
      };

      const sortedData = [...list].sort((a, b) => severityMetric(b) - severityMetric(a));
      
      const updateTime = new Date().toLocaleString('en-US', { 
        timeZone: 'Asia/Phnom_Penh', hour12: true,
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });

      let message = '🌬️ AIR QUALITY INDEX - CAMBODIA\n\n🏙️ Top 5 Locations\n\n';

      // Category helpers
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
        let category, primaryLine;

        if (aqiVal != null) {
          category = fromAQI(aqiVal);
          primaryLine = `📊 AQI: ${Number(aqiVal)} (${category.label})`;
        } else if (Number.isFinite(Number(pm25Val))) {
          category = fromPM25(pm25Val);
          primaryLine = `🧪 PM2.5: ${Number(pm25Val).toFixed(1)} µg/m³ (${category.label})`;
        } else {
          category = { label: 'Unknown', emoji: '⚪' };
          primaryLine = `📊 AQI: N/A (${category.label})`;
        }

        message += `${index + 1}. ${location}\n`;
        message += `   ${category.emoji} ${category.label}\n`;
        message += `   ${primaryLine}\n\n`;
      });
      
      message += `\n📅 Updated: ${updateTime} (ICT)\n`;
      message += `📍 Source: MEF Cambodia Real-time API`;

      await this.sendMessage(chatId, message, {
        inline_keyboard: [
          [{ text: '🔄 Refresh Data', callback_data: 'refresh_aqi' }],
          [{ text: '📊 View All Locations', callback_data: 'view_all_aqi' }],
          [{ text: '🏠 Main Menu', callback_data: 'main_menu' }]
        ]
      });

      this.log('COMMAND_SUCCESS', 'AQI response sent', { locations: list.length, isRefresh });

    } catch (error) {
      this.log('AQI_ERROR', error.message);
      await this.sendMessage(chatId, 
        '❌ Unable to fetch AQI data\n\n' +
        'The MEF API is currently unavailable or blocking requests. This might be due to:\n' +
        '• API server maintenance\n' +
        '• Network connectivity issues\n' +
        '• IP blocking from serverless environment\n\n' +
        'Please try again in a few minutes. If the issue persists, the API provider may be experiencing technical difficulties.',
        this.getMainMenuKeyboard()
      );
    }
  }

  // Handle All AQI command - COMPLETE ORIGINAL FUNCTIONALITY
  async handleAllAQICommand(chatId) {
    this.log('COMMAND', 'AQI all provinces request');
    try {
      await this.sendChatAction(chatId, 'typing');
      const aqiData = await this.fetchMefData('/realtime-api/aqi', 'aqi');
      const list = Array.isArray(aqiData) ? aqiData : 
                   Array.isArray(aqiData?.data) ? aqiData.data : 
                   Array.isArray(aqiData?.list) ? aqiData.list : null;
      
      if (!list || list.length === 0) throw new Error('No AQI data');

      const severityMetric = (d) => {
        const aqi = Number(d.aqi);
        const pm25 = Number(d.pm2_5);
        return Number.isFinite(aqi) ? aqi : Number.isFinite(pm25) ? pm25 : -Infinity;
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

      const sorted = [...list].sort((a, b) => severityMetric(b) - severityMetric(a));
      
      let message = '🌬️ AIR QUALITY INDEX - ALL LOCATIONS\n\n';
      
      sorted.forEach((data, i) => {
        const location = data.name || `Location ${i + 1}`;
        const aqi = data.aqi;
        const pm25 = data.pm2_5;
        
        let cat, primary;
        if (aqi != null) {
          cat = fromAQI(aqi);
          primary = `AQI ${Number(aqi)}`;
        } else if (pm25 != null) {
          cat = fromAQI(pm25 * 2);
          primary = `PM2.5 ${Number(pm25).toFixed(1)} µg/m³`;
        } else {
          cat = { label: 'Unknown', emoji: '⚪' };
          primary = 'N/A';
        }

        message += `${i + 1}. ${location} — ${cat.emoji} ${cat.label}\n   ${primary}\n\n`;
      });

      message += `📌 Source: MEF Cambodia (Realtime)`;

      const MAX = 3800;
      if (message.length <= MAX) {
        await this.sendMessage(chatId, message, { 
          inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
        });
      } else {
        const parts = [];
        for (let i = 0; i < message.length; i += MAX) {
          parts.push(message.slice(i, i + MAX));
        }
        for (let i = 0; i < parts.length; i++) {
          await this.sendMessage(chatId, parts[i]);
          await new Promise(r => setTimeout(r, 100));
        }
        await this.sendMessage(chatId, '🏁 End of list', { 
          inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'main_menu' }]] 
        });
      }

      this.log('COMMAND_SUCCESS', 'AQI all provinces sent', { count: list.length });
    } catch (error) {
      this.log('AQI_ALL_ERROR', error.message);
      await this.sendMessage(chatId, '❌ Unable to fetch complete AQI data.');
    }
  }

  // Handle Weather command - COMPLETE ORIGINAL FUNCTIONALITY
  async handleWeatherCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', isRefresh ? 'Refreshing weather data' : 'Weather request');
      await this.sendChatAction(chatId, 'typing');
      
      const weatherData = await this.fetchMefData('/realtime-api/weather', 'weather', isRefresh);
      const list = Array.isArray(weatherData) ? weatherData : [];
      
      if (!list.length) throw new Error('No weather data received');

      const updateTime = new Date().toLocaleString('en-US', { 
        timeZone: 'Asia/Phnom_Penh', hour12: true 
      });

      let message = '🌤️ WEATHER CONDITIONS - CAMBODIA\n\n';

      list.slice(0, 8).forEach((item, i) => {
        const name = item.name || `Location ${i + 1}`;
        const temp = item.temp_c || item.temperature_celsius;
        const condition = item.condition?.text || item.condition || '';
        const humidity = item.humidity;
        const windSpeed = item.wind_speed;
        
        message += `📍 ${name}\n`;
        if (temp != null) message += `🌡️ ${Number(temp).toFixed(1)}°C`;
        if (condition) message += ` | ${condition}`;
        message += '\n';
        if (humidity != null) message += `💧 Humidity: ${humidity}%\n`;
        if (windSpeed != null) message += `💨 Wind: ${windSpeed} km/h\n`;
        message += '\n';
      });

      message += `🔄 Updated: ${updateTime} (ICT)\n📌 Source: MEF Cambodia (Realtime)`;

      await this.sendMessage(chatId, message, {
        inline_keyboard: [
          [{ text: '🔄 Refresh', callback_data: 'refresh_weather' }],
          [{ text: '🏠 Main Menu', callback_data: 'main_menu' }]
        ]
      });

    } catch (error) {
      this.log('WEATHER_ERROR', error.message);
      await this.sendMessage(chatId, 
        '❌ Unable to fetch weather data\n\n' +
        'The MEF API is currently unavailable. This might be due to server maintenance or network issues. Please try again later.'
      );
    }
  }

  // Handle Exchange Rate command - COMPLETE ORIGINAL FUNCTIONALITY
  async handleExchangeCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', 'Exchange rate request');
      const data = await this.fetchMefData('/realtime-api/exchange-rate', 'exchange', isRefresh);
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
      
      if (!list.length) throw new Error('No exchange rate data received');

      const toValue = (obj) => obj?.average ?? obj?.rate ?? obj?.value ?? null;
      const toBuy = (obj) => obj?.buy ?? null;
      const toSell = (obj) => obj?.sell ?? null;

      let message = '💱 EXCHANGE RATES — All currencies (KHR)\n\n';
      let latestTs = 0;

      list.forEach((r, i) => {
        const code = r.currency || r.currency_id || r.code || `CUR${i + 1}`;
        const avg = toValue(r);
        const buy = toBuy(r);
        const sell = toSell(r);
        const lineParts = [];
        
        if (avg != null) lineParts.push(`${Number(avg).toLocaleString()} ៛`);
        if (buy != null || sell != null) {
          const bs = [
            buy != null ? `buy ${Number(buy).toLocaleString()}` : null, 
            sell != null ? `sell ${Number(sell).toLocaleString()}` : null
          ].filter(Boolean).join(' | ');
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
      message += `\n📌 Source: MEF Cambodia (Realtime)\n`;
      message += `🕒 Updated: ${updated.toLocaleString('en-US', { timeZone: 'Asia/Phnom_Penh' })}`;

      await this.sendMessage(chatId, message, { 
        inline_keyboard: [
          [{ text: '🔄 Refresh', callback_data: 'refresh_exchange' }],
          [{ text: '🏠 Main Menu', callback_data: 'main_menu' }]
        ]
      });

      this.log('COMMAND_SUCCESS', 'Exchange rate response sent', { count: list.length });
    } catch (error) {
      this.log('EXCHANGE_ERROR', error.message);
      await this.sendMessage(chatId, 
        '❌ Unable to fetch exchange rates\n\n' +
        'The MEF API is currently unavailable. Please try again later.'
      );
    }
  }

  // Handle CSX Index command - COMPLETE ORIGINAL FUNCTIONALITY
  async handleCSXIndexCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', isRefresh ? 'Refreshing CSX Index' : 'CSX Index request');
      await this.sendChatAction(chatId, 'typing');
      
      const indexData = await this.fetchMefData('/realtime-api/csx-index', 'csxIndex', isRefresh);
      const payload = Array.isArray(indexData) ? indexData[0] : (indexData?.data || indexData);
      
      if (!payload || payload.value == null) {
        throw new Error('No CSX index data');
      }

      const message = `📈 CSX INDEX (Realtime)\n\n` +
                      `📊 Index: ${Number(payload.value).toLocaleString()}\n` +
                      `📈 Change: ${payload.change ?? 'N/A'} (${payload.change_percent ?? 'N/A'}%) ${payload.change_up_down ?? ''}\n` +
                      `🔓 Open: ${payload.opening ?? 'N/A'} | 📈 High: ${payload.high ?? 'N/A'} | 📉 Low: ${payload.low ?? 'N/A'}\n` +
                      `🕐 Time: ${payload.index_time ?? 'N/A'} | 📅 Date: ${payload.date ?? 'N/A'}\n\n` +
                      `📌 Source: MEF Cambodia (CSX)`;

      await this.sendMessage(chatId, message, {
        inline_keyboard: [
          [{ text: '🔄 Refresh', callback_data: 'refresh_csx_index' }],
          [{ text: '🏠 Main Menu', callback_data: 'main_menu' }]
        ]
      });

      this.log('COMMAND_SUCCESS', 'CSX index response sent');
    } catch (error) {
      this.log('CSX_INDEX_ERROR', error.message);
      await this.sendMessage(chatId, 
        '❌ Unable to fetch CSX index\n\n' +
        'The MEF API is currently unavailable. Please try again later.'
      );
    }
  }

  // Handle CSX Summary command - COMPLETE ORIGINAL FUNCTIONALITY
  async handleCSXSummaryCommand(chatId, isRefresh = false) {
    try {
      this.log('COMMAND', isRefresh ? 'Refreshing CSX Summary' : 'CSX Summary request');
      await this.sendChatAction(chatId, 'typing');
      
      const summaryData = await this.fetchMefData('/realtime-api/csx-summary', 'csxSummary', isRefresh);
      const list = Array.isArray(summaryData?.data) ? summaryData.data : Array.isArray(summaryData) ? summaryData : [];
      
      if (!list.length) throw new Error('No CSX summary data');

      const sorted = [...list].sort((a, b) => {
        const aVal = Number(String(a.value || '0').replace(/,/g, ''));
        const bVal = Number(String(b.value || '0').replace(/,/g, ''));
        return bVal - aVal;
      });

      let message = `📊 CSX TRADE SUMMARY — All tickers\n\n`;
      
      sorted.forEach((item) => {
        const stock = item.stock || item.name || 'N/A';
        const close = item.close || 'N/A';
        const change = item.change || 'N/A';
        const changeIcon = item.change_up_down === 'up' ? '📈' : 
                          item.change_up_down === 'down' ? '📉' : '➖';
        const volume = item.volume || 'N/A';
        const value = item.value || 'N/A';
        
        message += `${stock}: Close ${close} (${changeIcon} ${change}) | Vol ${volume} | Val ${value}\n`;
      });

      message += `\n📌 Source: MEF Cambodia (CSX)`;

      const MAX = 3800;
      if (message.length <= MAX) {
        await this.sendMessage(chatId, message, { 
          inline_keyboard: [
            [{ text: '🔄 Refresh', callback_data: 'refresh_csx_summary' }],
            [{ text: '🏠 Main Menu', callback_data: 'main_menu' }]
          ]
        });
      } else {
        for (let i = 0; i < message.length; i += MAX) {
          await this.sendMessage(chatId, message.slice(i, i + MAX));
          await new Promise(r => setTimeout(r, 100));
        }
      }

      this.log('COMMAND_SUCCESS', 'CSX summary response sent', { count: list.length });
    } catch (error) {
      this.log('CSX_SUMMARY_ERROR', error.message);
      await this.sendMessage(chatId, 
        '❌ Unable to fetch CSX summary\n\n' +
        'The MEF API is currently unavailable. Please try again later.'
      );
    }
  }

  // Get main menu keyboard - EXACT ORIGINAL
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

  // Handle start command - EXACT ORIGINAL
  async handleStartCommand(chatId) {
    const message = '🤖 MEF Cambodia Bot\n\n' +
                   '📋 Select an option below or type a command:\n\n' +
                   '• 🌬️ AQI - Air Quality Index\n' +
                   '• 🌤️ Weather - Current conditions\n' +
                   '• 💱 Exchange - USD/KHR rates\n' +
                   '• 📊 CSX Index - Cambodia Securities Exchange Index\n' +
                   '• 📈 CSX Summary - CSX market summary\n\n' +
                   '⚡ Real-time Data | 🔄 Auto-updating';
    
    await this.sendMessage(chatId, message, this.getMainMenuKeyboard());
    this.log('COMMAND_SUCCESS', 'Start menu sent');
  }

  // Handle health command
  async handleHealthCommand(chatId) {
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    const memoryUsage = process.memoryUsage();
    const memoryMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);
    
    const message = `📊 BOT HEALTH STATUS\n\n` +
                   `✅ Status: Healthy\n` +
                   `⏱️ Uptime: ${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m ${uptime % 60}s\n` +
                   `💾 Memory: ${memoryMB}MB\n` +
                   `📈 Messages: ${this.stats.messagesProcessed}\n` +
                   `❌ API Errors: ${this.stats.apiErrors}\n` +
                   `🌐 Webhook Calls: ${this.stats.webhookCalls}`;
    
    await this.sendMessage(chatId, message);
    this.log('COMMAND_SUCCESS', 'Health status sent');
  }

  // Handle stats command
  async handleStatsCommand(chatId) {
    const uptime = Math.floor((Date.now() - this.startTime) / 1000);
    
    const message = `📈 BOT STATISTICS\n\n` +
                   `⏱️ Runtime: ${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m\n` +
                   `📨 Messages Processed: ${this.stats.messagesProcessed}\n` +
                   `❌ API Errors: ${this.stats.apiErrors}\n` +
                   `🌐 Webhook Calls: ${this.stats.webhookCalls}\n` +
                   `📊 Average Messages/min: ${(this.stats.messagesProcessed / (uptime / 60) || 0).toFixed(1)}\n\n` +
                   `🕒 Started: ${new Date(this.startTime).toLocaleString()}\n` +
                   `🌐 Mode: Webhook`;
    
    await this.sendMessage(chatId, message);
    this.log('COMMAND_SUCCESS', 'Statistics sent');
  }

  // Send message using HTTPS - NO MARKDOWN to avoid parsing errors
  async sendMessage(chatId, text, keyboard = null) {
    return new Promise((resolve, reject) => {
      const messageData = {
        chat_id: chatId,
        text: text
        // Removed parse_mode to avoid markdown parsing errors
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
        hostname: 'api.telegram.org',
        port: 443,
        path: `/bot${this.botToken}/sendMessage`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData)
        }
      };
      
      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const response = JSON.parse(data);
            if (response.ok) {
              this.log('MESSAGE_SENT', 'Response sent successfully', { chatId });
              resolve(response);
            } else {
              this.log('SEND_ERROR', response.description, { chatId });
              reject(new Error(response.description));
            }
          } catch (error) {
            this.log('SEND_ERROR', 'Failed to parse response', { error: error.message });
            reject(error);
          }
        });
      });
      
      req.on('error', (error) => {
        this.log('REQUEST_ERROR', error.message, { chatId });
        reject(error);
      });
      
      req.write(postData);
      req.end();
    });
  }

  // Handle webhook updates - COMPLETE ORIGINAL FUNCTIONALITY
  async handleWebhookUpdate(update) {
    this.stats.webhookCalls++;
    this.log('WEBHOOK', 'Received update via webhook', { type: update.update_id });

    try {
      this.stats.messagesProcessed++;

      // Handle callback queries (button clicks) - COMPLETE ORIGINAL
      if (update.callback_query) {
        const callbackQuery = update.callback_query;
        const chatId = callbackQuery.message.chat.id;
        const data = callbackQuery.data;
        const messageId = callbackQuery.message.message_id;
        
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

        // Handle button actions - COMPLETE ORIGINAL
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
            case 'main_menu':
              await this.handleStartCommand(chatId);
              break;
            case 'view_all_aqi':
              await this.handleAllAQICommand(chatId);
              break;
            default:
              await this.sendMessage(chatId, '⚠️ Unknown action. Please use the menu below.', this.getMainMenuKeyboard());
          }
        } catch (error) {
          this.log('CALLBACK_ERROR', `Error handling callback ${data}`, error.message);
          await this.sendMessage(chatId, 
            '❌ An error occurred\n\n' +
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
      
      // Handle regular messages - COMPLETE ORIGINAL
      if (update.message) {
        const message = update.message;
        const chatId = message.chat.id;
        const text = message.text || '';
        const isCommand = text.startsWith('/');
        
        this.log('MESSAGE', `Received: ${text}`, { 
          from: message.from?.username,
          chatId,
          isCommand
        });
        
        try {
          // Handle menu button clicks - COMPLETE ORIGINAL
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
              await this.handleStatsCommand(chatId);
              return;
            } else if (lowerText.includes('update') || lowerText.includes('refresh')) {
              // Force refresh all data
              Object.keys(this.cache).forEach(key => {
                this.cache[key].timestamp = 0;
              });
              await this.sendMessage(chatId, '🔄 Refreshing all data...');
              await this.handleStartCommand(chatId);
              return;
            } else if (lowerText.includes('start') || lowerText.includes('menu') || text === '🏠') {
              await this.handleStartCommand(chatId);
              return;
            }
          }
          
          // Handle commands - COMPLETE ORIGINAL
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
            await this.handleStartCommand(chatId);
          } else if (text === '/health') {
            await this.handleHealthCommand(chatId);
          } else if (text === '/stats' || text === '📊 Stats') {
            await this.handleStatsCommand(chatId);
          } else if (text.startsWith('/update')) {
            // Refresh caches and show menu
            Object.keys(this.cache).forEach(key => { this.cache[key].timestamp = 0; });
            await this.sendMessage(chatId, '🔄 Cache refreshed. Showing updated menu...');
            await this.handleStartCommand(chatId);
          } else {
            await this.sendMessage(chatId, '⚠️ Unknown command. Please use the menu below.', this.getMainMenuKeyboard());
          }
        } catch (error) {
          this.log('COMMAND_ERROR', error.message, { chatId, command: text });
          await this.sendMessage(chatId, '❌ Command failed. Please try again.');
        }
      }
    } catch (error) {
      this.log('UPDATE_ERROR', error.message);
    }
  }
}

export default async function handler(req, res) {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'GET') {
    return res.status(200).json({ 
      status: 'webhook_ready', 
      message: 'MEF Cambodia Bot webhook is active',
      timestamp: new Date().toISOString(),
      botTokenExists: !!process.env.BOT_TOKEN
    });
  }

  if (req.method === 'POST') {
    try {
      // Create bot instance for each request to avoid state issues
      const bot = new CompleteMEFBot();
      await bot.handleWebhookUpdate(req.body);
      return res.status(200).json({ status: 'ok' });
    } catch (error) {
      console.error('Webhook error:', error);
      return res.status(200).json({ status: 'error', message: error.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}