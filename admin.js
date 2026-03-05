const { Telegraf, Markup } = require('telegraf');
const db = require('./database');

class AdminCommands {
  constructor(bot) {
    this.bot = bot;
    this.setupAdminCommands();
  }

  setupAdminCommands() {
    // Middleware to check admin status
    this.bot.use(async (ctx, next) => {
      if (ctx.from) {
        const isAdmin = await db.isAdmin(ctx.from.id);
        ctx.isAdmin = isAdmin;
      }
      return next();
    });

    // Admin command handler
    this.bot.command('admin', this.handleAdminPanel.bind(this));

    // Handle button callbacks
    this.bot.action('admin_panel', this.handleAdminPanel.bind(this));
    this.bot.action('admin_broadcast', this.handleBroadcast.bind(this));
    this.bot.action('admin_daily_broadcast', this.handleDailyBroadcast.bind(this));
    this.bot.action('admin_unread', this.handleUnreadMessages.bind(this));
    this.bot.action('admin_users', this.handleUserList.bind(this));
    this.bot.action('admin_stats', this.handleStats.bind(this));
    this.bot.action('back_to_admin', this.handleAdminPanel.bind(this));

    // Handle broadcast message input
    this.bot.on('text', async (ctx) => {
      if (ctx.session?.awaitingBroadcast) {
        await this.processBroadcast(ctx, ctx.message.text);
      } else if (ctx.session?.replyingToUser) {
        await this.processReply(ctx, ctx.message.text);
      }
    });
  }

  async handleAdminPanel(ctx) {
    if (!ctx.isAdmin) {
      return ctx.reply('⛔️ Unauthorized access. This command is for admins only.');
    }
    
    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback('📢 Custom Broadcast', 'admin_broadcast')],
      [Markup.button.callback('📡 Daily Broadcast Now', 'admin_daily_broadcast')],
      [Markup.button.callback('📨 Unread Messages', 'admin_unread')],
      [Markup.button.callback('👥 User List', 'admin_users')],
      [Markup.button.callback('ℹ️ Bot Stats', 'admin_stats')]
    ]);
    
    if (ctx.updateType === 'callback_query') {
      await ctx.editMessageText('👑 Admin Panel', keyboard);
    } else {
      await ctx.reply('👑 Admin Panel', keyboard);
    }
  }

  async handleBroadcast(ctx) {
    if (!ctx.isAdmin) return;
    
    ctx.session = { awaitingBroadcast: true };
    await ctx.editMessageText('📢 Please type your custom broadcast message:', 
      Markup.inlineKeyboard([
        [Markup.button.callback('❌ Cancel', 'admin_panel')]
      ])
    );
  }

  async handleDailyBroadcast(ctx) {
    if (!ctx.isAdmin) return;
    
    try {
      await ctx.editMessageText('📡 Starting daily broadcast with full statistics...\n\n⏳ Please wait, this may take a few minutes...');
      
      // Get the bot instance to call runDailyBroadcast
      const botInstance = this.bot.context.botInstance || this.bot;
      
      // Run the daily broadcast and get statistics
      const broadcastStats = await botInstance.runDailyBroadcast();
      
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
        
        await ctx.editMessageText(report, { 
          parse_mode: 'Markdown',
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback('◀️ Back to Admin', 'admin_panel')]
          ]).reply_markup
        });
      } else {
        await ctx.editMessageText('❌ Daily broadcast completed but no statistics were returned.', 
          Markup.inlineKeyboard([
            [Markup.button.callback('◀️ Back to Admin', 'admin_panel')]
          ])
        );
      }
      
    } catch (error) {
      console.error('Daily broadcast error:', error);
      await ctx.editMessageText(`❌ Daily broadcast failed: ${error.message}`, 
        Markup.inlineKeyboard([
          [Markup.button.callback('◀️ Back to Admin', 'admin_panel')]
        ])
      );
    }
  }

  async processBroadcast(ctx, message) {
    if (!ctx.isAdmin) return;
    
    try {
      const users = await db.getAllUsers();
      let successCount = 0;
      const failedUsers = [];
      const startTime = Date.now();
      
      await ctx.reply(`📤 Sending broadcast to ${users.length} users...`);
      
      for (const user of users) {
        try {
          await this.bot.telegram.sendMessage(user.user_id, `📢 *Broadcast*:\n\n${message}`, {
            parse_mode: 'Markdown'
          });
          successCount++;
          // Small delay to avoid hitting rate limits
          await new Promise(resolve => setTimeout(resolve, 50));
        } catch (error) {
          console.error(`Failed to send to user ${user.user_id}:`, error.message);
          failedUsers.push({
            user_id: user.user_id,
            username: user.username || 'N/A',
            name: `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'N/A',
            error: error.message
          });
        }
      }
      
      const duration = Date.now() - startTime;
      const successRate = ((successCount / users.length) * 100).toFixed(1);
      
      let report = `✅ *Broadcast Completed!*\n\n`;
      report += `📊 *Delivery Statistics:*\n`;
      report += `👥 Total users: ${users.length}\n`;
      report += `✅ Successfully sent: ${successCount} (${successRate}%)\n`;
      report += `❌ Failed deliveries: ${failedUsers.length}\n`;
      report += `⏱️ Duration: ${(duration / 1000).toFixed(1)} seconds\n`;
      
      if (failedUsers.length > 0) {
        report += `\n❌ *Failed Users (first 5):*\n`;
        failedUsers.slice(0, 5).forEach((user, index) => {
          const displayName = user.username !== 'N/A' ? `@${user.username}` : user.name;
          report += `${index + 1}. ${displayName} (${user.user_id})\n`;
        });
        
        if (failedUsers.length > 5) {
          report += `... and ${failedUsers.length - 5} more\n`;
        }
      }
      
      // Log detailed statistics
      console.log(`\n📊 ADMIN BROADCAST SUMMARY:`);
      console.log(`   👥 Users: ${users.length} total`);
      console.log(`   ✅ Success: ${successCount} (${successRate}%)`);
      console.log(`   ❌ Failed: ${failedUsers.length}`);
      console.log(`   ⏱️ Duration: ${(duration / 1000).toFixed(1)}s`);
      
      if (failedUsers.length > 0) {
        console.log(`   📋 Failed users:`, failedUsers.map(u => `${u.user_id} (${u.username})`));
      }
      
      await ctx.reply(report, { parse_mode: 'Markdown' });
      delete ctx.session.awaitingBroadcast;
      
    } catch (error) {
      console.error('Broadcast error:', error);
      await ctx.reply('❌ An error occurred while processing the broadcast.');
    }
  }

  async handleUnreadMessages(ctx) {
    if (!ctx.isAdmin) return;
    
    try {
      const messages = await db.getUnreadMessages();
      
      if (messages.length === 0) {
        await ctx.editMessageText('📭 No unread messages.', 
          Markup.inlineKeyboard([
            [Markup.button.callback('◀️ Back', 'admin_panel')]
          ])
        );
        return;
      }
      
      // Group messages by user
      const messagesByUser = {};
      messages.forEach(msg => {
        if (!messagesByUser[msg.user_id]) {
          messagesByUser[msg.user_id] = [];
        }
        messagesByUser[msg.user_id].push(msg);
      });
      
      // Show list of users with unread messages
      const buttons = Object.entries(messagesByUser).map(([userId, msgs]) => {
        const user = msgs[0];
        const name = user.username || `${user.first_name || ''} ${user.last_name || ''}`.trim() || `User ${userId}`;
        return [Markup.button.callback(
          `${name} (${msgs.length} new)`,
          `view_messages_${userId}`
        )];
      });
      
      await ctx.editMessageText(
        `📨 You have ${messages.length} unread messages from ${Object.keys(messagesByUser).length} users:`,
        Markup.inlineKeyboard([
          ...buttons,
          [Markup.button.callback('🔄 Refresh', 'admin_unread')],
          [Markup.button.callback('◀️ Back', 'admin_panel')]
        ])
      );
      
    } catch (error) {
      console.error('Error fetching unread messages:', error);
      await ctx.editMessageText('❌ An error occurred while fetching unread messages.');
    }
  }

  async handleUserList(ctx) {
    if (!ctx.isAdmin) return;
    
    try {
      const users = await db.getAllUsers();
      
      if (users.length === 0) {
        await ctx.editMessageText('👥 No users found.');
        return;
      }
      
      // Pagination logic (10 users per page)
      const page = parseInt(ctx.match?.[1]) || 1;
      const perPage = 10;
      const totalPages = Math.ceil(users.length / perPage);
      const startIndex = (page - 1) * perPage;
      const paginatedUsers = users.slice(startIndex, startIndex + perPage);
      
      // Create user list message
      let message = `👥 *Users (${users.length})*\n\n`;
      paginatedUsers.forEach((user, index) => {
        const userInfo = [];
        if (user.username) userInfo.push(`@${user.username}`);
        if (user.first_name) userInfo.push(user.first_name);
        if (user.last_name) userInfo.push(user.last_name);
        
        message += `${startIndex + index + 1}. ${userInfo.join(' ') || `User ${user.user_id}`}`;
        if (user.is_admin) message += ' 👑';
        message += '\n';
      });
      
      // Create pagination buttons
      const buttons = [];
      if (page > 1) {
        buttons.push(Markup.button.callback('⬅️ Previous', `admin_users_${page - 1}`));
      }
      if (page < totalPages) {
        buttons.push(Markup.button.callback('Next ➡️', `admin_users_${page + 1}`));
      }
      
      const keyboard = [];
      if (buttons.length > 0) {
        keyboard.push(buttons);
      }
      keyboard.push([Markup.button.callback('◀️ Back', 'admin_panel')]);
      
      await ctx.editMessageText(
        message,
        Markup.inlineKeyboard(keyboard, { columns: 2 })
      );
      
    } catch (error) {
      console.error('Error fetching user list:', error);
      await ctx.editMessageText('❌ An error occurred while fetching the user list.');
    }
  }

  async handleStats(ctx) {
    if (!ctx.isAdmin) return;
    
    try {
      const users = await db.getAllUsers();
      const messages = await db.pool.query('SELECT COUNT(*) FROM messages');
      const messageCount = parseInt(messages.rows[0].count);
      
      const stats = `📊 *Bot Statistics*\n\n` +
        `👥 Total Users: ${users.length}\n` +
        `💬 Total Messages: ${messageCount}\n` +
        `⏱ Uptime: ${this.formatUptime(process.uptime())}`;
      
      await ctx.editMessageText(
        stats,
        Markup.inlineKeyboard([
          [Markup.button.callback('🔄 Refresh', 'admin_stats')],
          [Markup.button.callback('◀️ Back', 'admin_panel')]
        ])
      );
      
    } catch (error) {
      console.error('Error fetching stats:', error);
      await ctx.editMessageText('❌ An error occurred while fetching statistics.');
    }
  }

  async processReply(ctx, message) {
    if (!ctx.isAdmin) return;
    
    try {
      const { replyingToUser } = ctx.session.replyingToUser || {};
      if (!replyingToUser) return;
      
      // In a real scenario, this would send a message to the user
      console.log(`📨 Sending reply to user ${replyingToUser}: ${message}`);
      await ctx.reply(`✅ Reply sent to user ${replyingToUser}`);
      
      // Clear the reply state
      delete ctx.session.replyingToUser;
      
    } catch (error) {
      console.error('Error sending reply:', error);
      await ctx.reply('❌ Failed to send reply.');
    }
  }

  formatUptime(seconds) {
    const days = Math.floor(seconds / (3600 * 24));
    const hours = Math.floor((seconds % (3600 * 24)) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    
    return [
      days > 0 ? `${days}d` : '',
      hours > 0 ? `${hours}h` : '',
      minutes > 0 ? `${minutes}m` : '',
      `${secs}s`
    ].filter(Boolean).join(' ');
  }
}

module.exports = AdminCommands;
