const express = require('express');
const router = express.Router();
const { checkUrl, viewAllUrls, viewUrlById, checkJobStatus } = require('../controller/urlController');

router.post('/checkUrl', (req, res) => {
  checkUrl(req, res);
});

router.post('/viewAllUrls', (req, res) => {
    viewAllUrls(req, res);
});

router.post('/viewUrlById/:id', (req, res) => {
    viewUrlById(req, res);
}); 

router.get('/job/:jobId', (req, res) => {
  checkJobStatus(req, res);
});

module.exports = router;

