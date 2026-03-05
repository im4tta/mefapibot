const { Pool } = require('pg');
require('dotenv').config();

const SCHEMA = `
  -- Users table
  CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT UNIQUE NOT NULL,
    username VARCHAR(100),
    first_name VARCHAR(100),
    last_name VARCHAR(100),
    is_admin BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    last_seen TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );

  -- Messages table
  CREATE TABLE IF NOT EXISTS messages (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT REFERENCES users(user_id) ON DELETE CASCADE,
    message_text TEXT,
    is_from_admin BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );

  -- User settings table
  CREATE TABLE IF NOT EXISTS user_settings (
    user_id BIGINT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    last_read_message_id BIGINT DEFAULT 0,
    settings JSONB DEFAULT '{}'::jsonb
  );
`;

const INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_messages_user_id ON messages(user_id)',
  'CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at)',
  'CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)',
  'CREATE INDEX IF NOT EXISTS idx_users_is_admin ON users(is_admin)'
];

async function initDatabase() {
  if (!process.env.DATABASE_URL) {
    console.error('❌ Error: DATABASE_URL is not set in environment variables');
    process.exit(1);
  }

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
    connectionTimeoutMillis: 10000, // 10 seconds
    idleTimeoutMillis: 30000, // 30 seconds
  });

  const client = await pool.connect().catch(err => {
    console.error('❌ Failed to connect to the database:');
    console.error(err);
    process.exit(1);
  });

  try {
    console.log('🔌 Connected to the database');
    
    // Create tables
    console.log('🔄 Creating tables...');
    await client.query(SCHEMA);
    
    // Create indexes
    console.log('📊 Creating indexes...');
    for (const query of INDEXES) {
      await client.query(query);
    }
    
    // Add admin user if specified
    if (process.env.ADMIN_USER_IDS) {
      const adminIds = process.env.ADMIN_USER_IDS.split(',').map(id => parseInt(id.trim()));
      for (const adminId of adminIds) {
        await client.query(
          'INSERT INTO users (user_id, is_admin) VALUES ($1, true) ON CONFLICT (user_id) DO UPDATE SET is_admin = true',
          [adminId]
        );
      }
      console.log(`✅ Added ${adminIds.length} admin user(s)`);
    }
    
    console.log('✅ Database initialization completed successfully!');
    
  } catch (error) {
    console.error('❌ Error during database initialization:');
    console.error(error);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
    console.log('🔌 Database connection closed');
  }
}

// Handle unhandled promise rejections
process.on('unhandledRejection', (err) => {
  console.error('Unhandled Rejection:', err);
  process.exit(1);
});

// Run the initialization
initDatabase();
