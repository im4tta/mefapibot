const { Pool } = require('pg');
require('dotenv').config();

class Database {
  constructor() {
    this.pool = new Pool({
      connectionString: process.env.DATABASE_URL || 'postgresql://user:password@localhost:5432/yourdb',
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });
    this.init();
  }

  async init() {
    try {
      await this.createTables();
      console.log('Database initialized successfully');
    } catch (error) {
      console.error('Failed to initialize database:', error);
      throw error;
    }
  }

  async createTables() {
    const client = await this.pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id BIGSERIAL PRIMARY KEY,
          user_id BIGINT UNIQUE NOT NULL,
          username VARCHAR(100),
          first_name VARCHAR(100),
          last_name VARCHAR(100),
          is_admin BOOLEAN DEFAULT false,
          is_subscribed BOOLEAN DEFAULT true,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
          last_seen TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS messages (
          id BIGSERIAL PRIMARY KEY,
          user_id BIGINT REFERENCES users(user_id) ON DELETE CASCADE,
          message_text TEXT,
          is_from_admin BOOLEAN DEFAULT false,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
        
        -- Ensure column exists for older deployments
        ALTER TABLE users ADD COLUMN IF NOT EXISTS is_subscribed BOOLEAN DEFAULT true;
      `);
    } finally {
      client.release();
    }
  }

  async getUser(userId) {
    const result = await this.pool.query(
      'SELECT * FROM users WHERE user_id = $1',
      [userId]
    );
    return result.rows[0];
  }

  async createOrUpdateUser(user) {
    const { id, username, first_name, last_name } = user;
    const query = `
      INSERT INTO users (user_id, username, first_name, last_name, last_seen)
      VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
      ON CONFLICT (user_id) 
      DO UPDATE SET 
        username = EXCLUDED.username,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        last_seen = CURRENT_TIMESTAMP
      RETURNING *;
    `;
    
    const result = await this.pool.query(query, [id, username, first_name, last_name]);
    return result.rows[0];
  }

  async saveMessage(userId, messageText, isFromAdmin = false) {
    const query = `
      INSERT INTO messages (user_id, message_text, is_from_admin)
      VALUES ($1, $2, $3)
      RETURNING *;
    `;
    
    const result = await this.pool.query(query, [userId, messageText, isFromAdmin]);
    return result.rows[0];
  }

  async getMessages(userId, limit = 50) {
    const result = await this.pool.query(
      'SELECT * FROM messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
      [userId, limit]
    );
    return result.rows;
  }

  async getAllUsers() {
    const result = await this.pool.query('SELECT * FROM users ORDER BY last_seen DESC');
    return result.rows;
  }

  async getSubscribedUsers() {
    const result = await this.pool.query('SELECT * FROM users WHERE is_subscribed = true ORDER BY last_seen DESC');
    return result.rows;
  }

  async getUnreadMessages() {
    const result = await this.pool.query(`
      SELECT m.*, u.username, u.first_name, u.last_name 
      FROM messages m
      JOIN users u ON m.user_id = u.user_id
      WHERE m.is_from_admin = false
      AND m.id > COALESCE((
        SELECT last_read_message_id 
        FROM user_settings 
        WHERE user_id = m.user_id
      ), 0)
      ORDER BY m.created_at ASC
    `);
    return result.rows;
  }

  async markMessagesAsRead(userId) {
    await this.pool.query(`
      INSERT INTO user_settings (user_id, last_read_message_id)
      SELECT user_id, MAX(id)
      FROM messages
      WHERE user_id = $1
      GROUP BY user_id
      ON CONFLICT (user_id) 
      DO UPDATE SET 
        last_read_message_id = EXCLUDED.last_read_message_id
    `, [userId]);
  }

  async makeAdmin(userId) {
    await this.pool.query(
      'UPDATE users SET is_admin = true WHERE user_id = $1',
      [userId]
    );
  }

  async isAdmin(userId) {
    const result = await this.pool.query(
      'SELECT is_admin FROM users WHERE user_id = $1',
      [userId]
    );
    return result.rows[0]?.is_admin || false;
  }

  async setSubscription(userId, isSubscribed) {
    const result = await this.pool.query(
      'UPDATE users SET is_subscribed = $2, last_seen = CURRENT_TIMESTAMP WHERE user_id = $1 RETURNING *',
      [userId, !!isSubscribed]
    );
    return result.rows[0];
  }
}

module.exports = new Database();
