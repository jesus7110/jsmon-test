const Queue = require('bull');
const Url = require('../model/urlSchemma');

// Create Redis queue with throttling configuration
const scrapeQueue = new Queue('url-scraping', {
  redis: process.env.REDIS_URI
    ? process.env.REDIS_URI
    : {
        host: process.env.REDIS_HOST || 'localhost',
        port: process.env.REDIS_PORT || 6379,
        username: process.env.REDIS_USERNAME,
        password: process.env.REDIS_PASSWORD,
      },
  // Throttling: Process max 5 jobs per 10 seconds
  limiter: {
    max: 5,        // Max number of jobs
    duration: 10000, // Per 10 seconds (milliseconds)
  },
  // Job processing options
  defaultJobOptions: {
    attempts: 3,     // Retry failed jobs 3 times
    backoff: {
      type: 'exponential',
      delay: 2000,   // Initial delay: 2 seconds
    },
    removeOnComplete: {
      age: 3600,     // Keep completed jobs for 1 hour
    },
    removeOnFail: {
      age: 86400,    // Keep failed jobs for 24 hours
    },
  },
});

const checkUrl = async (req, res) => {
  const { url } = req.body;
  
  if (!url) {
    return res.status(400).json({ 
      error: 'URL is required' 
    });
  }

  try {
    // Create initial URL record with 'pending' status
    const urlRecord = new Url({
      url: url,
      request: {
        url: url,
        method: 'GET',
      },
      metadata: {
        timestamp: new Date(),
      },
      status: 'pending', // Add status field
    });
    
    const savedRecord = await urlRecord.save();
    
    // Add job to queue
    const job = await scrapeQueue.add(
      {
        url: url,
        urlId: savedRecord._id.toString(),
      },
      {
        // Priority: higher number = higher priority
        priority: 1,
        // Job ID for tracking
        jobId: savedRecord._id.toString(),
      }
    );

    // Return immediate response with job ID
    res.status(202).json({ 
      message: 'URL check queued for processing',
      jobId: job.id,
      urlId: savedRecord._id,
      status: 'pending',
      estimatedWaitTime: await getEstimatedWaitTime(scrapeQueue),
    });
  } catch (error) {
    res.status(500).json({ 
      error: 'Failed to queue URL check',
      message: error.message 
    });
  }
};

// Helper function to estimate queue wait time
async function getEstimatedWaitTime(queue) {
  const waiting = await queue.getWaitingCount();
  const active = await queue.getActiveCount();
  const delayed = await queue.getDelayedCount();
  
  // Rough estimate: 10 seconds per job (based on throttling)
  const estimatedSeconds = (waiting + delayed) * 2; // 2 seconds per job
  
  return {
    queuePosition: waiting + 1,
    activeJobs: active,
    estimatedSeconds,
  };
}

// Endpoint to check job status
const checkJobStatus = async (req, res) => {
  const { jobId } = req.params;
  
  try {
    const job = await scrapeQueue.getJob(jobId);
    
    if (!job) {
      return res.status(404).json({ 
        error: 'Job not found' 
      });
    }
    
    const state = await job.getState();
    const progress = job.progress();
    
    const status = {
      jobId: job.id,
      state, // 'waiting', 'active', 'completed', 'failed', 'delayed'
      progress,
      data: job.data,
    };
    
    // If completed, include result
    if (state === 'completed') {
      status.result = job.returnvalue;
      
      // Fetch updated URL record
      const urlRecord = await Url.findById(job.data.urlId);
      status.urlRecord = urlRecord;
    }
    
    // If failed, include error
    if (state === 'failed') {
      status.error = job.failedReason;
    }
    
    res.status(200).json(status);
  } catch (error) {
    res.status(500).json({ 
      error: 'Failed to check job status',
      message: error.message 
    });
  }
};

const viewAllUrls = async (req, res) => {
  const urls = await Url.find();
  res.status(200).json({ urls });
};

const viewUrlById = async (req, res) => {
  const { id } = req.params;
  const url = await Url.findById(id);
  res.status(200).json({ url });
};


module.exports = { 
  checkUrl, 
  viewAllUrls, 
  viewUrlById,
  checkJobStatus,
  scrapeQueue, // Export queue for worker setup
};