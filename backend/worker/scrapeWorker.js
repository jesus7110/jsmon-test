const Queue = require('bull');
const { execFile } = require('child_process');
const util = require('util');
const path = require('path');
const mongoose = require('mongoose');
const Url = require('../model/urlSchemma');
const connectDB = require('../config/db');
require('dotenv').config(); // Load environment variables

const execFilePromise = util.promisify(execFile);

// Initialize worker - connect to DB first
async function initializeWorker() {
  try {
    // Connect to MongoDB and wait for connection
    await connectDB();
    console.log('✅ MongoDB connected in worker');
    
    // Verify MongoDB connection
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection not ready');
    }
    
    // Start processing jobs
    startProcessing();
  } catch (error) {
    console.error('❌ Failed to initialize worker:', error);
    process.exit(1);
  }
}

// Connect to the same queue (with same config as controller)
// Build Redis config object, only including auth if provided
const redisConfig = process.env.REDIS_URI
  ? process.env.REDIS_URI
  : (() => {
      const config = {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        maxRetriesPerRequest: null, // Disable retries, let Bull handle them
        enableReadyCheck: true,
        retryStrategy: (times) => {
          const delay = Math.min(times * 50, 2000);
          console.log(`Redis retry attempt ${times}, waiting ${delay}ms...`);
          return delay;
        },
        reconnectOnError: (err) => {
          const targetError = 'READONLY';
          if (err.message.includes(targetError)) {
            return true;
          }
          return false;
        },
      };
      
      // Only add username/password if they're provided
      if (process.env.REDIS_USERNAME) {
        config.username = process.env.REDIS_USERNAME;
      }
      if (process.env.REDIS_PASSWORD) {
        config.password = process.env.REDIS_PASSWORD;
      }
      
      return config;
    })();

const scrapeQueue = new Queue('url-scraping', {
  redis: redisConfig,
});

async function waitForQueueReady() {
  try {
    // Check if already ready
    const isReady = await scrapeQueue.isReady();
    if (isReady) {
      console.log(`[${new Date().toISOString()}] ✅ Queue is already ready`);
      return;
    }
    
    // Wait for ready event with timeout
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        scrapeQueue.off('ready', onReady);
        scrapeQueue.off('error', onError);
        reject(new Error('Queue ready timeout after 10 seconds'));
      }, 10000);
      
      const onReady = () => {
        clearTimeout(timeout);
        scrapeQueue.off('error', onError);
        console.log(`[${new Date().toISOString()}] ✅ Queue is ready and connected to Redis`);
        resolve();
      };
      
      const onError = (err) => {
        clearTimeout(timeout);
        scrapeQueue.off('ready', onReady);
        reject(err);
      };
      
      scrapeQueue.once('ready', onReady);
      scrapeQueue.once('error', onError);
    });
  } catch (error) {
    throw error;
  }
}

async function startProcessing() {
  try {
    // Wait for queue to be ready before processing
    await waitForQueueReady();
    console.log(`[${new Date().toISOString()}] ✅ Starting job processor...`);
    setupJobProcessor();
  } catch (error) {
    console.error(`[${new Date().toISOString()}] ❌ Failed to wait for queue ready:`, error.message);
    console.error('Retrying in 5 seconds...');
    setTimeout(() => startProcessing(), 5000);
  }
}

function setupJobProcessor() {
  console.log(`[${new Date().toISOString()}] 🔧 Setting up job processor...`);
  
  // Process jobs - Bull will respect the limiter configured in the queue
  // Concurrency: process 1 job at a time (can be increased if needed)
  scrapeQueue.process(1, async (job) => {
    const { url, urlId } = job.data;
    
    try {
      // Verify MongoDB connection before processing
      if (mongoose.connection.readyState !== 1) {
        throw new Error('MongoDB connection lost');
      }
      
      // Update job progress
      await job.progress(10);
      
      // Call Python microservice
      console.log(`[${new Date().toISOString()}] Processing URL: ${url}`);
      
      // Use absolute path to Python script
      const pythonScriptPath = path.resolve(__dirname, '../../microservice/scraper_api.py');
      
      // Ensure URL has protocol
      const urlToScrape = url.startsWith('http') ? url : `http://${url}`;
      
      const { stdout, stderr } = await execFilePromise('python3', [
        pythonScriptPath,
        '--url', urlToScrape,
        '--json',
      ]);
      
      if (stderr) {
        console.warn('Python stderr:', stderr);
      }
    
      await job.progress(70);
      
      // Parse Python output
      const results = JSON.parse(stdout);
      
      if (!Array.isArray(results) || results.length === 0) {
        throw new Error('Python script did not return valid results');
      }
      
      // Save transactions to MongoDB
      // Use first transaction for main URL record (your schema stores one URL per record)
      const transaction = results[0];
      
      const urlRecord = await Url.findByIdAndUpdate(
        urlId,
        {
          $set: {
            url: transaction.url || urlToScrape,
            request: {
              url: transaction.request?.url || urlToScrape,
              method: transaction.request?.method || 'GET',
              headers: transaction.request?.headers ? new Map(Object.entries(transaction.request.headers)) : new Map(),
              body: transaction.request?.body || null,
            },
            response: {
              status_code: transaction.response?.status_code || null,
              status_text: transaction.response?.status_text || null,
              headers: transaction.response?.headers ? new Map(Object.entries(transaction.response.headers)) : new Map(),
              body: transaction.response?.body || null,
              body_size: transaction.response?.body_size || 0,
              response_time_ms: transaction.response?.response_time_ms || 0,
            },
            metadata: {
              timestamp: transaction.metadata?.timestamp ? new Date(transaction.metadata.timestamp) : new Date(),
              final_url: transaction.metadata?.final_url || null,
              content_type: transaction.metadata?.content_type || null,
            },
            error: transaction.error || null,
            status: 'completed',
          },
        },
        { new: true, upsert: false }
      );
      
      if (!urlRecord) {
        throw new Error(`URL record not found: ${urlId}`);
      }
    
      await job.progress(100);
      
      console.log(`[${new Date().toISOString()}] ✅ Job ${job.id} completed successfully`);
      
      return {
        success: true,
        urlId,
        transactionsCount: results.length,
        urlRecord: urlRecord.toObject(),
      };
      
    } catch (error) {
      console.error(`[${new Date().toISOString()}] ❌ Error processing job ${job.id}:`, error);
      console.error('Stack trace:', error.stack);
      
      // Update URL record with error
      try {
        await Url.findByIdAndUpdate(
          urlId,
          {
            $set: {
              status: 'failed',
              error: error.message || String(error),
            },
          },
          { new: true }
        );
      } catch (dbError) {
        console.error('Failed to update error status in DB:', dbError);
      }
      
      throw error; // Re-throw to mark job as failed
    }
  });

  // Event listeners for monitoring
  scrapeQueue.on('completed', (job, result) => {
    console.log(`[${new Date().toISOString()}] ✅ Job ${job.id} completed:`, JSON.stringify(result, null, 2));
  });

  scrapeQueue.on('failed', (job, err) => {
    console.error(`[${new Date().toISOString()}] ❌ Job ${job.id} failed:`, err.message);
    if (err.stack) {
      console.error('Stack trace:', err.stack);
    }
  });

  scrapeQueue.on('stalled', (job) => {
    console.warn(`[${new Date().toISOString()}] ⚠️  Job ${job.id} stalled`);
  });

  scrapeQueue.on('error', (error) => {
    console.error(`[${new Date().toISOString()}] ❌ Queue error:`, error);
    // Don't exit on connection errors - let it retry
    if (error.code === 'ECONNRESET' || error.code === 'ECONNREFUSED') {
      console.log(`[${new Date().toISOString()}] 🔄 Redis connection lost, will retry...`);
    }
  });

  scrapeQueue.on('ready', () => {
    console.log(`[${new Date().toISOString()}] ✅ Queue ready and connected to Redis`);
  });

  // Handle Redis client events for better debugging
  scrapeQueue.on('ioredis:error', (error) => {
    console.error(`[${new Date().toISOString()}] ❌ Redis client error:`, error.message);
  });
  
  scrapeQueue.on('ioredis:close', () => {
    console.warn(`[${new Date().toISOString()}] ⚠️  Redis connection closed`);
  });
  
  scrapeQueue.on('ioredis:reconnecting', (ms) => {
    console.log(`[${new Date().toISOString()}] 🔄 Redis reconnecting in ${ms}ms...`);
  });

  scrapeQueue.on('waiting', (jobId) => {
    console.log(`[${new Date().toISOString()}] 📋 Job ${jobId} is waiting`);
  });

  scrapeQueue.on('active', (job) => {
    console.log(`[${new Date().toISOString()}] 🔄 Job ${job.id} is now active`);
  });

  console.log(`[${new Date().toISOString()}] ✅ Job processor registered successfully`);
  console.log(`[${new Date().toISOString()}] ✅ Scrape worker started and listening for jobs...`);
  console.log(`[${new Date().toISOString()}] MongoDB readyState: ${mongoose.connection.readyState} (1=connected)`);
  
  // Verify worker is registered and check queue stats
  setTimeout(async () => {
    try {
      await scrapeQueue.isReady();
      const counts = await scrapeQueue.getJobCounts();
      console.log(`[${new Date().toISOString()}] 📊 Queue stats:`, JSON.stringify(counts, null, 2));
    } catch (err) {
      console.error(`[${new Date().toISOString()}] Error getting queue stats:`, err.message);
    }
  }, 2000);
}

// Start the worker
initializeWorker();

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, closing worker...');
  await scrapeQueue.close();
  await mongoose.connection.close();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, closing worker...');
  await scrapeQueue.close();
  await mongoose.connection.close();
  process.exit(0);
});