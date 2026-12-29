import express from 'express';
import app from './app.js';

if (!express || !app) {
  throw new Error('Express app failed to initialize');
}

export default app;
