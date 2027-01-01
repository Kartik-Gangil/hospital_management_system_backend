
const { createClient } = require('redis')

const dotenv = require('dotenv');
dotenv.config();

const redisClient = createClient(
    { url: process.env.REDIS_URL, }
)
redisClient.connect()
    .then(() => console.log('Redis client connected'))
    .catch((err) => console.error('Redis client connection failed:', err));
redisClient.on('error', err => console.log('Redis Client Error', err));

const redisSubscriber = createClient({
    url: process.env.REDIS_URL // Redis server URL
});

// Connect to Redis
redisSubscriber.connect()
    .then(() => console.log("Redis subscriber connected"))
    .catch(console.error);


module.exports = {redisClient , redisSubscriber};