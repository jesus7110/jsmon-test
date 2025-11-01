const mongoose = require('mongoose');

const urlSchema = new mongoose.Schema({
    // Original URL that was scraped
    url: {
        type: String,
        required: true,
        index: true
    },
    
    // Request information
    request: {
        url: {
            type: String,
            required: true
        },
        method: {
            type: String,
            default: 'GET',
            enum: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']
        },
        headers: {
            type: Map,
            of: String,
            default: {}
        },
        body: {
            type: String,
            default: null
        }
    },
    
    // Response information
    response: {
        status_code: {
            type: Number,
            default: null
        },
        status_text: {
            type: String,
            default: null
        },
        headers: {
            type: Map,
            of: String,
            default: {}
        },
        body: {
            type: String,
            default: null
        },
        body_size: {
            type: Number,
            default: 0
        },
        response_time_ms: {
            type: Number,
            default: 0
        }
    },
    
    // Metadata
    metadata: {
        timestamp: {
            type: Date,
            default: Date.now
        },
        final_url: {
            type: String,
            default: null
        },
        content_type: {
            type: String,
            default: null
        }
    },
    
    // Error information
    error: {
        type: String,
        default: null
    }
}, {
    timestamps: true // Adds createdAt and updatedAt automatically
});


const Url = mongoose.model('Url', urlSchema);

module.exports = Url;