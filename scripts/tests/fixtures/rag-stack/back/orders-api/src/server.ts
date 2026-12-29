import express from 'express';
import { createOrder, getOrder } from './handlers';

const app = express();
app.get('/orders/:id', getOrder);
app.post('/orders', createOrder);
app.listen(process.env.PORT);
