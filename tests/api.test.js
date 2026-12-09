import mongoose from 'mongoose';
import request from 'supertest';
import os from 'node:os';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import app from '../server.js';
import User from '../models/User.js';
import Task from '../models/Task.js';
import Activity from '../models/Activity.js';

const TEST_MONGO_URI =
  process.env.MONGO_URI_TEST || 'mongodb://127.0.0.1:27017/pulseworks_jest_test';

jest.setTimeout(30000);

describe('PulseWorks AI Backend API Tests', () => {
  let authCookie;
  let createdTaskId;

  beforeAll(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'jest_test_jwt_secret_12345';
    await mongoose.connect(TEST_MONGO_URI, {
      serverSelectionTimeoutMS: 10000,
      runtimeAdapters: { os },
    });
    await Promise.all([
      User.deleteMany({}),
      Task.deleteMany({}),
      Activity.deleteMany({}),
    ]);
  }, 30000);

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
    }
    await mongoose.disconnect();
  }, 30000);

  // =========================================================
  // 1. REGISTER API TESTS
  // =========================================================
  describe('POST /api/auth/register', () => {
    it('should register a new user with valid data and set an HttpOnly JWT cookie', async () => {
      const res = await request(app).post('/api/auth/register').send({
        fullName: 'Jest Tester',
        email: 'jestuser@pulseworks.ai',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });

      expect(res.statusCode).toBe(201);
      expect(res.body.message).toBe('Workspace account created successfully');
      expect(res.body.user).toBeDefined();
      expect(res.body.user.email).toBe('jestuser@pulseworks.ai');
      expect(res.body.user.password).toBeUndefined();
      expect(res.headers['set-cookie']).toBeDefined();
      expect(res.headers['set-cookie'][0]).toMatch(/token=/);
      expect(res.headers['set-cookie'][0]).toMatch(/HttpOnly/i);
    });

    it('should return 400 when required fields are missing', async () => {
      const res = await request(app).post('/api/auth/register').send({
        fullName: 'Incomplete User',
        email: 'incomplete@pulseworks.ai',
      });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('All fields are required');
    });

    it('should return 400 for an invalid email format', async () => {
      const res = await request(app).post('/api/auth/register').send({
        fullName: 'Bad Email',
        email: 'not-an-email',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('Please enter a valid email address');
    });

    it('should return 400 when password is shorter than 6 characters', async () => {
      const res = await request(app).post('/api/auth/register').send({
        fullName: 'Short Pass',
        email: 'shortpass@pulseworks.ai',
        password: '123',
        confirmPassword: '123',
      });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('Password must be at least 6 characters');
    });

    it('should return 400 when passwords do not match', async () => {
      const res = await request(app).post('/api/auth/register').send({
        fullName: 'Mismatch Pass',
        email: 'mismatch@pulseworks.ai',
        password: 'Password123!',
        confirmPassword: 'DifferentPassword!',
      });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('Passwords do not match');
    });

    it('should return 409 when registering with a duplicate email', async () => {
      const res = await request(app).post('/api/auth/register').send({
        fullName: 'Duplicate User',
        email: 'jestuser@pulseworks.ai',
        password: 'Password123!',
        confirmPassword: 'Password123!',
      });

      expect(res.statusCode).toBe(409);
      expect(res.body.message).toBe('An account with this email already exists');
    });
  });

  // =========================================================
  // 2. LOGIN API TESTS
  // =========================================================
  describe('POST /api/auth/login', () => {
    it('should log in an existing user with valid credentials and return a JWT cookie', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'jestuser@pulseworks.ai',
        password: 'Password123!',
      });

      expect(res.statusCode).toBe(200);
      expect(res.body.message).toBe('Logged in successfully');
      expect(res.body.user.email).toBe('jestuser@pulseworks.ai');
      expect(res.headers['set-cookie']).toBeDefined();

      authCookie = res.headers['set-cookie'];
    });

    it('should return 400 when email or password is missing', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'jestuser@pulseworks.ai',
      });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('Please enter both email and password');
    });

    it('should return 401 for a non-existent email', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'unknown@pulseworks.ai',
        password: 'Password123!',
      });

      expect(res.statusCode).toBe(401);
      expect(res.body.message).toBe('Invalid email or password');
    });

    it('should return 401 for an incorrect password', async () => {
      const res = await request(app).post('/api/auth/login').send({
        email: 'jestuser@pulseworks.ai',
        password: 'WrongPassword!',
      });

      expect(res.statusCode).toBe(401);
      expect(res.body.message).toBe('Invalid email or password');
    });
  });

  // =========================================================
  // 3. DASHBOARD (TASKS & ACTIVITY FEED) API TESTS
  // =========================================================
  describe('Dashboard APIs (/api/tasks & /api/tasks/activities)', () => {
    it('should return 401 when accessing dashboard tasks without authentication', async () => {
      const res = await request(app).get('/api/tasks');

      expect(res.statusCode).toBe(401);
      expect(res.body.message).toBe('Not authorized, please log in');
    });

    it('should reject creating a task with title shorter than 3 characters', async () => {
      const res = await request(app)
        .post('/api/tasks')
        .set('Cookie', authCookie)
        .send({
          title: 'ab',
          description: 'Too short title',
          status: 'To do',
          priority: 'Medium',
          dueDate: '2026-12-20',
        });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('Title must be 3-120 characters');
    });

    it('should reject creating a task with an invalid due date', async () => {
      const res = await request(app)
        .post('/api/tasks')
        .set('Cookie', authCookie)
        .send({
          title: 'Valid Task Title',
          description: 'Missing valid date',
          status: 'To do',
          priority: 'Low',
          dueDate: 'invalid-date',
        });

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('Please provide a valid due date');
    });

    it('should create valid tasks for dashboard testing', async () => {
      const futureDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
      const pastDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();

      const res1 = await request(app)
        .post('/api/tasks')
        .set('Cookie', authCookie)
        .send({
          title: 'Prepare Q4 report',
          description: 'Compile Q4 metrics for leadership review',
          status: 'Doing',
          priority: 'High',
          dueDate: futureDate,
        });

      expect(res1.statusCode).toBe(201);
      expect(res1.body.task.title).toBe('Prepare Q4 report');
      createdTaskId = res1.body.task._id;

      const res2 = await request(app)
        .post('/api/tasks')
        .set('Cookie', authCookie)
        .send({
          title: 'Overdue Security Review',
          description: 'Audit dependencies and permissions',
          status: 'To do',
          priority: 'High',
          dueDate: pastDate,
        });
      expect(res2.statusCode).toBe(201);

      const res3 = await request(app)
        .post('/api/tasks')
        .set('Cookie', authCookie)
        .send({
          title: 'Archive Sprint Notes',
          description: 'Completed sprint retrospective notes',
          status: 'Done',
          priority: 'Low',
          dueDate: futureDate,
        });
      expect(res3.statusCode).toBe(201);
    });

    it('should fetch all tasks for the logged-in user', async () => {
      const res = await request(app).get('/api/tasks').set('Cookie', authCookie);

      expect(res.statusCode).toBe(200);
      expect(Array.isArray(res.body.tasks)).toBe(true);
      expect(res.body.tasks.length).toBe(3);
    });

    it('should filter tasks by status and search query', async () => {
      const res = await request(app)
        .get('/api/tasks?status=Doing&search=Q4')
        .set('Cookie', authCookie);

      expect(res.statusCode).toBe(200);
      expect(res.body.tasks.length).toBe(1);
      expect(res.body.tasks[0].title).toBe('Prepare Q4 report');
    });

    it('should return 400 for an invalid task ID on GET /api/tasks/:id', async () => {
      const res = await request(app)
        .get('/api/tasks/invalid-id-123')
        .set('Cookie', authCookie);

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toBe('Invalid resource identifier');
    });

    it('should update a task status and record it in the activity feed', async () => {
      const updateRes = await request(app)
        .put(`/api/tasks/${createdTaskId}`)
        .set('Cookie', authCookie)
        .send({ status: 'Done' });

      expect(updateRes.statusCode).toBe(200);
      expect(updateRes.body.task.status).toBe('Done');

      const actRes = await request(app)
        .get('/api/tasks/activities')
        .set('Cookie', authCookie);

      expect(actRes.statusCode).toBe(200);
      expect(Array.isArray(actRes.body.activities)).toBe(true);
      expect(actRes.body.activities.length).toBeGreaterThanOrEqual(3);
      expect(actRes.body.activities[0].message).toContain('Completed task');
    });
  });

  // =========================================================
  // 4. ANALYTICS API TESTS
  // =========================================================
  describe('GET /api/analytics', () => {
    it('should return 401 when accessing analytics without authentication', async () => {
      const res = await request(app).get('/api/analytics');

      expect(res.statusCode).toBe(401);
      expect(res.body.message).toBe('Not authorized, please log in');
    });

    it('should return accurate task analytics summary and breakdowns', async () => {
      const res = await request(app).get('/api/analytics').set('Cookie', authCookie);

      expect(res.statusCode).toBe(200);
      expect(res.body.summary).toEqual({
        totalTasks: 3,
        pendingTasks: 1,
        inProgressTasks: 0,
        completedTasks: 2,
        highPriorityTasks: 2,
        overdueTasks: 1,
        completionRate: 67,
      });

      expect(res.body.byStatus).toEqual([
        { name: 'To do', count: 1 },
        { name: 'Doing', count: 0 },
        { name: 'Done', count: 2 },
      ]);

      expect(res.body.byPriority).toEqual([
        { name: 'Low', count: 1 },
        { name: 'Medium', count: 0 },
        { name: 'High', count: 2 },
      ]);
    });
  });
});
