// ============================================
// ENERGISCAN ENTERPRISE - COMPLETE BACKEND
// Single file with all functionality
// ============================================

const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const csv = require('csv-parser');
const xlsx = require('xlsx');
const { body, validationResult } = require('express-validator');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

// ============================================
// CONFIGURATION
// ============================================

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(__dirname));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100
});
app.use('/api/', limiter);

// ============================================
// IN-MEMORY DATABASE (for simplicity)
// Replace with real database in production
// ============================================

let users = [];
let machines = [];
let readings = [];
let alerts = [];
let reports = [];
let uploads = [];

// Default admin user
users.push({
  id: uuidv4(),
  email: 'admin@energiscan.com',
  password: bcrypt.hashSync('admin123', 10),
  name: 'Admin User',
  role: 'admin',
  facilityName: 'EnergiScan HQ',
  tariffRate: 8.5,
  co2Factor: 0.82,
  settings: {},
  createdAt: new Date()
});

// Sample machines
const sampleMachines = [
  { id: 'CNC-01', name: 'CNC Mill #1', type: 'CNC Mill', location: 'Bay A', rated: 22.5, shift: 16, status: 'online', added: '2026-01-10' },
  { id: 'CNC-02', name: 'CNC Mill #2', type: 'CNC Mill', location: 'Bay A', rated: 18.5, shift: 16, status: 'online', added: '2026-01-10' },
  { id: 'LAT-01', name: 'Lathe #1', type: 'Lathe', location: 'Bay B', rated: 11.0, shift: 12, status: 'warning', added: '2026-01-15' },
  { id: 'PRS-01', name: 'Hydraulic Press', type: 'Press', location: 'Bay C', rated: 37.0, shift: 8, status: 'online', added: '2026-01-20' },
  { id: 'CMP-01', name: 'Compressor A', type: 'Compressor', location: 'Utility', rated: 15.0, shift: 24, status: 'online', added: '2026-02-01' },
  { id: 'HVAC-1', name: 'HVAC Unit 1', type: 'HVAC', location: 'Roof', rated: 12.0, shift: 24, status: 'online', added: '2026-02-10' },
  { id: 'FRN-01', name: 'Furnace #1', type: 'Furnace', location: 'Bay D', rated: 55.0, shift: 8, status: 'offline', added: '2026-02-15' },
  { id: 'MOT-01', name: 'Conveyor Motor', type: 'Motor', location: 'Floor', rated: 7.5, shift: 16, status: 'online', added: '2026-02-20' }
];

sampleMachines.forEach(m => {
  machines.push({
    ...m,
    userId: users[0].id,
    createdAt: new Date(),
    updatedAt: new Date()
  });
});

// Generate sample readings for each machine
machines.forEach(machine => {
  for (let i = 0; i < 100; i++) {
    const timestamp = new Date(Date.now() - i * 3600000);
    const power = machine.status === 'offline' ? 0 : machine.rated * (0.3 + Math.random() * 0.5);

    readings.push({
      id: uuidv4(),
      machineId: machine.id,
      timestamp,
      power,
      voltage: 400 + Math.random() * 20,
      current: power * 1000 / (400 * 1.732),
      powerFactor: 0.85 + Math.random() * 0.1,
      temperature: 35 + Math.random() * 15,
      efficiency: machine.status === 'offline' ? 0 : 75 + Math.random() * 15,
      createdAt: new Date()
    });
  }
});

// ============================================
// MIDDLEWARE
// ============================================

// Authentication middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key', (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
};

// Admin only middleware
const requireAdmin = (req, res, next) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
};

// File upload configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = 'uploads';
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir);
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['.csv', '.xlsx', '.xls', '.json'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file type'));
    }
  }
});

// ============================================
// UTILITY FUNCTIONS
// ============================================

const generateToken = (user) => {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role
    },
    process.env.JWT_SECRET || 'your-secret-key',
    { expiresIn: process.env.JWT_EXPIRE || '7d' }
  );
};

const calculateStats = (userId) => {
  const userMachines = machines.filter(m => m.userId === userId);

  const totalPower = userMachines.reduce((sum, m) => {
    const latestReading = readings
      .filter(r => r.machineId === m.id)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
    return sum + (latestReading?.power || 0);
  }, 0);

  const onlineCount = userMachines.filter(m => m.status === 'online').length;

  const avgEfficiency = userMachines.reduce((sum, m) => {
    const latestReading = readings
      .filter(r => r.machineId === m.id)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];
    return sum + (latestReading?.efficiency || 0);
  }, 0) / (userMachines.length || 1);

  const user = users.find(u => u.id === userId);
  const monthlyCost = totalPower * 24 * 30 * (user?.tariffRate || 8.5);

  return {
    totalPower,
    onlineCount,
    totalMachines: userMachines.length,
    avgEfficiency,
    monthlyCost
  };
};

// ============================================
// AUTHENTICATION ROUTES
// ============================================

app.post('/api/auth/register', [
  body('email').isEmail(),
  body('password').isLength({ min: 6 }),
  body('name').notEmpty()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { email, password, name } = req.body;

  if (users.find(u => u.email === email)) {
    return res.status(400).json({ error: 'User already exists' });
  }

  const user = {
    id: uuidv4(),
    email,
    password: bcrypt.hashSync(password, 10),
    name,
    role: 'viewer',
    facilityName: 'My Facility',
    tariffRate: 8.5,
    co2Factor: 0.82,
    settings: {},
    createdAt: new Date()
  };

  users.push(user);

  const token = generateToken(user);

  res.status(201).json({
    message: 'User created successfully',
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role
    }
  });
});

app.post('/api/auth/login', [
  body('email').isEmail(),
  body('password').notEmpty()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { email, password } = req.body;

  const user = users.find(u => u.email === email);
  if (!user || !bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = generateToken(user);

  res.json({
    message: 'Login successful',
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      facilityName: user.facilityName,
      tariffRate: user.tariffRate
    }
  });
});

// ============================================
// MACHINE ROUTES
// ============================================

// Get all machines for user
app.get('/api/machines', authenticateToken, (req, res) => {
  const userMachines = machines
    .filter(m => m.userId === req.user.id)
    .map(m => {
      const latestReading = readings
        .filter(r => r.machineId === m.id)
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];

      return {
        ...m,
        currentReading: latestReading || null
      };
    });

  res.json(userMachines);
});

// Get single machine
app.get('/api/machines/:id', authenticateToken, (req, res) => {
  const machine = machines.find(m => m.id === req.params.id && m.userId === req.user.id);

  if (!machine) {
    return res.status(404).json({ error: 'Machine not found' });
  }

  const machineReadings = readings
    .filter(r => r.machineId === machine.id)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 100);

  res.json({
    ...machine,
    readings: machineReadings
  });
});

// Create machine
app.post('/api/machines', authenticateToken, [
  body('id').notEmpty(),
  body('name').notEmpty(),
  body('type').notEmpty(),
  body('rated').isNumeric()
], (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { id, name, type, location, rated, shift, status } = req.body;

  if (machines.find(m => m.id === id && m.userId === req.user.id)) {
    return res.status(400).json({ error: 'Machine ID already exists' });
  }

  const machine = {
    id,
    name,
    type,
    location: location || 'Unspecified',
    rated: parseFloat(rated),
    shift: parseInt(shift) || 16,
    status: status || 'online',
    added: new Date().toISOString().split('T')[0],
    userId: req.user.id,
    createdAt: new Date(),
    updatedAt: new Date()
  };

  machines.push(machine);
  res.status(201).json(machine);
});

// Update machine
app.put('/api/machines/:id', authenticateToken, (req, res) => {
  const machine = machines.find(m => m.id === req.params.id && m.userId === req.user.id);

  if (!machine) {
    return res.status(404).json({ error: 'Machine not found' });
  }

  Object.assign(machine, req.body, { updatedAt: new Date() });
  res.json(machine);
});

// Delete machine
app.delete('/api/machines/:id', authenticateToken, (req, res) => {
  const index = machines.findIndex(m => m.id === req.params.id && m.userId === req.user.id);

  if (index === -1) {
    return res.status(404).json({ error: 'Machine not found' });
  }

  machines.splice(index, 1);

  // Also delete associated readings and alerts
  const readingIndices = readings.filter(r => r.machineId === req.params.id);
  readingIndices.forEach(r => {
    const idx = readings.findIndex(rd => rd.id === r.id);
    readings.splice(idx, 1);
  });

  res.json({ message: 'Machine deleted successfully' });
});

// ============================================
// READINGS ROUTES
// ============================================

// Get latest readings
app.get('/api/readings/latest', authenticateToken, (req, res) => {
  const userMachines = machines.filter(m => m.userId === req.user.id);

  const latestReadings = userMachines.map(m => {
    const reading = readings
      .filter(r => r.machineId === m.id)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];

    return {
      machineId: m.id,
      machineName: m.name,
      ...reading
    };
  });

  res.json(latestReadings);
});

// Get readings for a machine
app.get('/api/readings/:machineId', authenticateToken, (req, res) => {
  const { machineId } = req.params;
  const { limit = 100, from, to } = req.query;

  const machine = machines.find(m => m.id === machineId && m.userId === req.user.id);
  if (!machine) {
    return res.status(404).json({ error: 'Machine not found' });
  }

  let machineReadings = readings.filter(r => r.machineId === machineId);

  if (from) {
    machineReadings = machineReadings.filter(r => new Date(r.timestamp) >= new Date(from));
  }
  if (to) {
    machineReadings = machineReadings.filter(r => new Date(r.timestamp) <= new Date(to));
  }

  machineReadings = machineReadings
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, parseInt(limit));

  res.json(machineReadings);
});

// Add reading (simulated or from IoT)
app.post('/api/readings', authenticateToken, (req, res) => {
  const { machineId, power, voltage, current, powerFactor, temperature, efficiency } = req.body;

  const machine = machines.find(m => m.id === machineId && m.userId === req.user.id);
  if (!machine) {
    return res.status(404).json({ error: 'Machine not found' });
  }

  const reading = {
    id: uuidv4(),
    machineId,
    timestamp: new Date(),
    power,
    voltage,
    current,
    powerFactor,
    temperature,
    efficiency,
    createdAt: new Date()
  };

  readings.push(reading);

  // Check for alerts
  if (temperature > 75) {
    alerts.push({
      id: uuidv4(),
      machineId,
      type: 'warning',
      message: `High temperature: ${temperature.toFixed(1)}°C`,
      timestamp: new Date(),
      resolved: false
    });
  }

  if (efficiency < 70) {
    alerts.push({
      id: uuidv4(),
      machineId,
      type: 'warning',
      message: `Low efficiency: ${efficiency.toFixed(1)}%`,
      timestamp: new Date(),
      resolved: false
    });
  }

  // Emit via WebSocket
  io.emit('new-reading', {
    machineId,
    machineName: machine.name,
    ...reading
  });

  res.status(201).json(reading);
});

// ============================================
// ALERTS ROUTES
// ============================================

// Get alerts
app.get('/api/alerts', authenticateToken, (req, res) => {
  const { resolved, limit = 50 } = req.query;

  const userMachineIds = machines
    .filter(m => m.userId === req.user.id)
    .map(m => m.id);

  let userAlerts = alerts.filter(a => userMachineIds.includes(a.machineId));

  if (resolved !== undefined) {
    userAlerts = userAlerts.filter(a => a.resolved === (resolved === 'true'));
  }

  userAlerts = userAlerts
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, parseInt(limit));

  res.json(userAlerts);
});

// Resolve alert
app.put('/api/alerts/:id/resolve', authenticateToken, (req, res) => {
  const alert = alerts.find(a => a.id === req.params.id);

  if (!alert) {
    return res.status(404).json({ error: 'Alert not found' });
  }

  const machine = machines.find(m => m.id === alert.machineId && m.userId === req.user.id);
  if (!machine) {
    return res.status(403).json({ error: 'Access denied' });
  }

  alert.resolved = true;
  alert.resolvedAt = new Date();

  res.json(alert);
});

// ============================================
// STATISTICS ROUTES
// ============================================

// Get dashboard stats
app.get('/api/stats/dashboard', authenticateToken, (req, res) => {
  const stats = calculateStats(req.user.id);

  // Get recent alerts
  const userMachineIds = machines
    .filter(m => m.userId === req.user.id)
    .map(m => m.id);

  const recentAlerts = alerts
    .filter(a => userMachineIds.includes(a.machineId) && !a.resolved)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 5);

  // Get power history (last 24 hours)
  const now = new Date();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

  const powerHistory = [];
  for (let i = 0; i < 24; i++) {
    const hour = new Date(now.getTime() - i * 60 * 60 * 1000);
    const hourReadings = readings.filter(r => {
      const machine = machines.find(m => m.id === r.machineId);
      return machine && machine.userId === req.user.id &&
        new Date(r.timestamp) >= hour &&
        new Date(r.timestamp) < new Date(hour.getTime() + 60 * 60 * 1000);
    });

    const avgPower = hourReadings.length > 0
      ? hourReadings.reduce((sum, r) => sum + r.power, 0) / hourReadings.length
      : 0;

    powerHistory.unshift({
      hour: hour.getHours(),
      power: avgPower
    });
  }

  res.json({
    stats,
    recentAlerts,
    powerHistory
  });
});

// Get analytics
app.get('/api/stats/analytics', authenticateToken, (req, res) => {
  const { period = '30' } = req.query;
  const days = parseInt(period);

  const userMachines = machines.filter(m => m.userId === req.user.id);
  const user = users.find(u => u.id === req.user.id);

  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const periodReadings = readings.filter(r => {
    const machine = machines.find(m => m.id === r.machineId);
    return machine && machine.userId === req.user.id && new Date(r.timestamp) >= startDate;
  });

  // Energy consumption by machine
  const consumptionByMachine = userMachines.map(m => {
    const machineReadings = periodReadings.filter(r => r.machineId === m.id);
    const totalEnergy = machineReadings.reduce((sum, r) => sum + r.power, 0) * (m.shift / 24);

    return {
      machineId: m.id,
      machineName: m.name,
      energy: totalEnergy,
      cost: totalEnergy * (user?.tariffRate || 8.5)
    };
  });

  // Daily averages
  const dailyAverages = [];
  for (let i = 0; i < days; i++) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    date.setHours(0, 0, 0, 0);

    const nextDate = new Date(date);
    nextDate.setDate(nextDate.getDate() + 1);

    const dayReadings = readings.filter(r => {
      const machine = machines.find(m => m.id === r.machineId);
      return machine && machine.userId === req.user.id &&
        new Date(r.timestamp) >= date &&
        new Date(r.timestamp) < nextDate;
    });

    const avgPower = dayReadings.length > 0
      ? dayReadings.reduce((sum, r) => sum + r.power, 0) / dayReadings.length
      : 0;

    dailyAverages.unshift({
      date: date.toISOString().split('T')[0],
      power: avgPower,
      energy: avgPower * 24
    });
  }

  res.json({
    consumptionByMachine,
    dailyAverages,
    totalEnergy: consumptionByMachine.reduce((sum, m) => sum + m.energy, 0),
    totalCost: consumptionByMachine.reduce((sum, m) => sum + m.cost, 0)
  });
});

// ============================================
// REPORTS ROUTES
// ============================================

// Generate report
app.post('/api/reports/generate', authenticateToken, (req, res) => {
  const { type, period, format, machineIds } = req.body;

  const userMachines = machines.filter(m =>
    m.userId === req.user.id &&
    (!machineIds || machineIds.includes(m.id))
  );

  const days = period === 'today' ? 1 :
    period === 'week' ? 7 :
      period === 'month' ? 30 :
        period === 'quarter' ? 90 : 365;

  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const reportReadings = readings.filter(r => {
    const machine = machines.find(m => m.id === r.machineId);
    return machine && machine.userId === req.user.id &&
      userMachines.some(m => m.id === r.machineId) &&
      new Date(r.timestamp) >= startDate;
  });

  const user = users.find(u => u.id === req.user.id);

  const report = {
    id: uuidv4(),
    type,
    period,
    format,
    generatedAt: new Date(),
    userId: req.user.id,
    data: {
      machines: userMachines.map(m => {
        const machineReadings = reportReadings.filter(r => r.machineId === m.id);
        const avgPower = machineReadings.length > 0
          ? machineReadings.reduce((sum, r) => sum + r.power, 0) / machineReadings.length
          : 0;

        return {
          ...m,
          avgPower,
          totalEnergy: avgPower * m.shift * days,
          cost: avgPower * m.shift * days * (user?.tariffRate || 8.5)
        };
      }),
      summary: {
        totalMachines: userMachines.length,
        totalEnergy: userMachines.reduce((sum, m) => {
          const avgPower = reportReadings
            .filter(r => r.machineId === m.id)
            .reduce((s, r) => s + r.power, 0) / (reportReadings.filter(r => r.machineId === m.id).length || 1);
          return sum + avgPower * m.shift * days;
        }, 0),
        totalCost: userMachines.reduce((sum, m) => {
          const avgPower = reportReadings
            .filter(r => r.machineId === m.id)
            .reduce((s, r) => s + r.power, 0) / (reportReadings.filter(r => r.machineId === m.id).length || 1);
          return sum + avgPower * m.shift * days * (user?.tariffRate || 8.5);
        }, 0)
      }
    }
  };

  reports.push(report);
  res.json(report);
});

// Get reports
app.get('/api/reports', authenticateToken, (req, res) => {
  const userReports = reports
    .filter(r => r.userId === req.user.id)
    .sort((a, b) => new Date(b.generatedAt) - new Date(a.generatedAt));

  res.json(userReports);
});

// Get single report
app.get('/api/reports/:id', authenticateToken, (req, res) => {
  const report = reports.find(r => r.id === req.params.id && r.userId === req.user.id);

  if (!report) {
    return res.status(404).json({ error: 'Report not found' });
  }

  res.json(report);
});

// Delete report
app.delete('/api/reports/:id', authenticateToken, (req, res) => {
  const index = reports.findIndex(r => r.id === req.params.id && r.userId === req.user.id);

  if (index === -1) {
    return res.status(404).json({ error: 'Report not found' });
  }

  reports.splice(index, 1);
  res.json({ message: 'Report deleted' });
});

// ============================================
// AI ROUTES
// ============================================

// AI analysis endpoint
app.post('/api/ai/analyze', authenticateToken, async (req, res) => {
  const { prompt } = req.body;

  if (!prompt) {
    return res.status(400).json({ error: 'Prompt is required' });
  }

  // Get context data
  const stats = calculateStats(req.user.id);
  const user = users.find(u => u.id === req.user.id);
  const userMachines = machines.filter(m => m.userId === req.user.id);

  const machineDetails = userMachines.map(m => {
    const latestReading = readings
      .filter(r => r.machineId === m.id)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))[0];

    return {
      name: m.name,
      id: m.id,
      type: m.type,
      status: m.status,
      power: latestReading?.power || 0,
      efficiency: latestReading?.efficiency || 0,
      temperature: latestReading?.temperature || 0,
      powerFactor: latestReading?.powerFactor || 0
    };
  });

  // In a real implementation, you would call OpenAI/Claude API here
  // For now, we'll return a simulated response based on the data

  const responses = {
    'reduce energy cost': `Based on your current usage of ${stats.totalPower.toFixed(1)} kW:
1. ${machineDetails.filter(m => m.efficiency < 75).length} machines have low efficiency (below 75%). Schedule maintenance for: ${machineDetails.filter(m => m.efficiency < 75).map(m => m.name).join(', ')}
2. Implement peak shaving between 2-5 PM when demand is highest
3. Consider capacitor banks for machines with PF < 0.9: ${machineDetails.filter(m => m.powerFactor < 0.9).map(m => m.name).join(', ')}
4. Estimated monthly savings: ₹${(stats.monthlyCost * 0.12).toFixed(0)}`,

    'maintenance priorities': `Maintenance Priority List:
🔴 CRITICAL: ${machineDetails.filter(m => m.status === 'offline').map(m => m.name).join(', ') || 'None'}
🟡 HIGH: ${machineDetails.filter(m => m.efficiency < 70 || m.temperature > 75).map(m => m.name).join(', ') || 'None'}
🟢 LOW: ${machineDetails.filter(m => m.efficiency > 85 && m.temperature < 60).map(m => m.name).join(', ') || 'None'}`,

    'efficiency improvements': `Efficiency Analysis:
- Fleet average: ${stats.avgEfficiency.toFixed(1)}%
- Best performer: ${machineDetails.reduce((best, m) => m.efficiency > best.efficiency ? m : best, machineDetails[0])?.name}
- Worst performer: ${machineDetails.reduce((worst, m) => m.efficiency < worst.efficiency ? m : worst, machineDetails[0])?.name}

Recommendations:
1. Retune CNC machines for optimal load
2. Check belt tension on conveyor systems
3. Clean HVAC filters (efficiency drop detected)`
  };

  // Find best matching response
  let response = responses['efficiency improvements']; // default
  for (const [key, value] of Object.entries(responses)) {
    if (prompt.toLowerCase().includes(key)) {
      response = value;
      break;
    }
  }

  res.json({
    response,
    context: {
      stats,
      machines: machineDetails,
      facility: user?.facilityName
    }
  });
});

// ============================================
// UPLOAD ROUTES
// ============================================

// Upload file
app.post('/api/upload', authenticateToken, upload.single('file'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }

  const { machineId, dataType } = req.body;

  const machine = machines.find(m => m.id === machineId && m.userId === req.user.id);
  if (!machine) {
    return res.status(400).json({ error: 'Invalid machine' });
  }

  let records = [];
  const filePath = req.file.path;
  const ext = path.extname(req.file.originalname).toLowerCase();

  try {
    if (ext === '.csv') {
      // Parse CSV
      const fileContent = fs.readFileSync(filePath, 'utf8');
      const Papa = require('papaparse');
      const result = Papa.parse(fileContent, { header: true });
      records = result.data;
    } else if (ext === '.xlsx' || ext === '.xls') {
      // Parse Excel
      const workbook = xlsx.readFile(filePath);
      const sheetName = workbook.SheetNames[0];
      records = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);
    } else if (ext === '.json') {
      // Parse JSON
      const fileContent = fs.readFileSync(filePath, 'utf8');
      records = JSON.parse(fileContent);
    }

    // Process records (simplified)
    const processedCount = records.length;

    uploads.push({
      id: uuidv4(),
      filename: req.file.originalname,
      machineId,
      machineName: machine.name,
      dataType,
      records: processedCount,
      uploadedAt: new Date(),
      userId: req.user.id
    });

    // Clean up file
    fs.unlinkSync(filePath);

    res.json({
      message: 'File processed successfully',
      filename: req.file.originalname,
      records: processedCount
    });

  } catch (error) {
    // Clean up file on error
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    res.status(500).json({ error: error.message });
  }
});

// Get upload history
app.get('/api/uploads', authenticateToken, (req, res) => {
  const userUploads = uploads
    .filter(u => u.userId === req.user.id)
    .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));

  res.json(userUploads);
});

// ============================================
// SETTINGS ROUTES
// ============================================

// Get user settings
app.get('/api/settings', authenticateToken, (req, res) => {
  const user = users.find(u => u.id === req.user.id);

  res.json({
    facilityName: user.facilityName,
    tariffRate: user.tariffRate,
    co2Factor: user.co2Factor,
    settings: user.settings
  });
});

// Update settings
app.put('/api/settings', authenticateToken, (req, res) => {
  const user = users.find(u => u.id === req.user.id);

  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }

  const { facilityName, tariffRate, co2Factor, settings } = req.body;

  if (facilityName) user.facilityName = facilityName;
  if (tariffRate) user.tariffRate = parseFloat(tariffRate);
  if (co2Factor) user.co2Factor = parseFloat(co2Factor);
  if (settings) user.settings = { ...user.settings, ...settings };

  res.json({
    message: 'Settings updated',
    facilityName: user.facilityName,
    tariffRate: user.tariffRate,
    co2Factor: user.co2Factor
  });
});

// ============================================
// WEBSOCKET HANDLING
// ============================================

io.on('connection', (socket) => {
  console.log('New client connected');

  socket.on('authenticate', (token) => {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
      socket.userId = decoded.id;
      socket.join(`user-${decoded.id}`);
      socket.emit('authenticated', { success: true });
    } catch (error) {
      socket.emit('authenticated', { success: false });
    }
  });

  socket.on('subscribe-machine', (machineId) => {
    if (socket.userId) {
      socket.join(`machine-${machineId}`);
    }
  });

  socket.on('unsubscribe-machine', (machineId) => {
    socket.leave(`machine-${machineId}`);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected');
  });
});

// Simulation function to generate real-time data
const startSimulation = () => {
  setInterval(() => {
    machines.forEach(machine => {
      if (machine.status === 'offline') return;

      const power = machine.rated * (0.3 + Math.random() * 0.5);
      const temperature = 35 + Math.random() * 20;
      const efficiency = 70 + Math.random() * 20;

      const reading = {
        id: uuidv4(),
        machineId: machine.id,
        timestamp: new Date(),
        power,
        voltage: 400 + Math.random() * 20,
        current: power * 1000 / (400 * 1.732),
        powerFactor: 0.85 + Math.random() * 0.1,
        temperature,
        efficiency,
        createdAt: new Date()
      };

      readings.push(reading);

      // Keep readings array manageable (last 1000 readings per machine)
      const machineReadings = readings.filter(r => r.machineId === machine.id);
      if (machineReadings.length > 1000) {
        const toRemove = machineReadings
          .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp))
          .slice(0, machineReadings.length - 1000);

        toRemove.forEach(r => {
          const index = readings.findIndex(rd => rd.id === r.id);
          readings.splice(index, 1);
        });
      }

      // Check for alerts
      if (temperature > 75) {
        alerts.push({
          id: uuidv4(),
          machineId: machine.id,
          type: 'warning',
          message: `High temperature: ${temperature.toFixed(1)}°C`,
          timestamp: new Date(),
          resolved: false
        });
      }

      if (efficiency < 70) {
        alerts.push({
          id: uuidv4(),
          machineId: machine.id,
          type: 'warning',
          message: `Low efficiency: ${efficiency.toFixed(1)}%`,
          timestamp: new Date(),
          resolved: false
        });
      }

      // Emit via WebSocket
      io.to(`user-${machine.userId}`).to(`machine-${machine.id}`).emit('reading-update', {
        machineId: machine.id,
        machineName: machine.name,
        ...reading
      });
    });
  }, 5000); // Update every 5 seconds
};

// ============================================
// HEALTH CHECK
// ============================================

app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date(),
    stats: {
      users: users.length,
      machines: machines.length,
      readings: readings.length,
      alerts: alerts.length,
      reports: reports.length
    }
  });
});

// ============================================
// ERROR HANDLING
// ============================================

app.use((err, req, res, next) => {
  console.error(err.stack);

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large (max 10MB)' });
    }
  }

  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined
  });
});

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ============================================
// START SERVER
// ============================================

const PORT = process.env.PORT || 5000;

server.listen(PORT, () => {
  console.log(`=================================`);
  console.log(`🚀 EnergiScan Backend Server`);
  console.log(`=================================`);
  console.log(`📡 Server running on port ${PORT}`);
  console.log(`🔗 API: http://localhost:${PORT}/api`);
  console.log(`📊 WebSocket: ws://localhost:${PORT}`);
  console.log(`=================================`);
  console.log(`📊 Statistics:`);
  console.log(`   Users: ${users.length}`);
  console.log(`   Machines: ${machines.length}`);
  console.log(`   Readings: ${readings.length}`);
  console.log(`   Alerts: ${alerts.length}`);
  console.log(`=================================`);
  console.log(`🔐 Test credentials:`);
  console.log(`   Email: admin@energiscan.com`);
  console.log(`   Password: admin123`);
  console.log(`=================================`);

  // Start simulation
  startSimulation();
});

// ============================================
// GRACEFUL SHUTDOWN
// ============================================

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully');
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});