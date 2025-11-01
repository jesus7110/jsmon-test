// express server

const express = require('express');
const app = express();

const urlRouter = require('./routes/urlRouter');
const connectDB = require('./config/db');


require('dotenv').config();
connectDB();

const port = process.env.PORT || 3005;

// Middleware - JSOn parser

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get('/heatlh', (req,res) => {
  res.send('Server Status OK'); 
});

app.use('/api/v1', urlRouter);



app.listen(port, () => {
  console.log(`Server is running on port ${port}`);
});