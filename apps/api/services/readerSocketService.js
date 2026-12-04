const { WebSocketServer, WebSocket } = require('ws');
const logger = require('../utils/logger');

const gatewayConnections = new Map();
const dashboardConnections = new Set();
const readerStatuses = new Set(['connecting', 'ready', 'reading', 'stopped', 'error', 'offline']);
let webSocketServer;
let heartbeatTimer;

function remoteAddress(request) {
  const forwarded = request?.headers?.['x-forwarded-for'];
  if (forwarded) return String(forwarded).split(',')[0].trim();
  return request?.socket?.remoteAddress || 'unknown';
}

function connectionMetadata(socket, extra = {}) {
  return {
    connection_id: socket.connectionId,
    remote_ip: socket.remoteIp,
    role: socket.role || 'unknown',
    ...(socket.readerCode ? { reader_code: socket.readerCode } : {}),
    ...extra,
  };
}

function closeAction(code) {
  if (code === 1000 || code === 1001) return 'Koneksi ditutup normal. Hardware boleh melakukan reconnect.';
  if (code === 1006) return 'Koneksi terputus mendadak. Periksa jaringan, URL WebSocket, tunnel, dan proses gateway di Orange Pi.';
  if (code === 1008) return 'Server menolak koneksi. Periksa token, role gateway, dan reader_code.';
  return 'Periksa log hardware, jaringan, dan alasan penutupan koneksi.';
}

function rejectionAction(code) {
  if (code === 'INVALID_TOKEN') return 'Samakan token handshake hardware dengan RFID_GATEWAY_TOKEN di backend, lalu restart gateway.';
  if (code === 'UNKNOWN_READER') return 'Gunakan reader_code yang ada di RFID_READER_CODES, biasanya orangepi-reader-02 untuk Outbound/Trash.';
  if (code === 'READER_CODE_REQUIRED') return 'Tambahkan reader_code pada pesan hello hardware.';
  return 'Periksa pesan hello hardware dan konfigurasi gateway.';
}

function redactPayloadPreview(payload) {
  return String(payload)
    .replace(/((?:"|')?(?:token|gateway_token)(?:"|')?\s*:\s*)(?:"[^"]*"|'[^']*'|[^,}\s]+)/gi, '$1"<redacted>"')
    .replace(/\s+/g, ' ')
    .slice(0, 240);
}

function sendJson(socket, message) {
  if (socket.readyState !== WebSocket.OPEN) {
    logger.warn('websocket.send_failed', connectionMetadata(socket, {
      message_type: message?.type || 'unknown',
      ready_state: socket.readyState,
      action: 'Pastikan koneksi WebSocket gateway masih aktif sebelum mengirim pesan.',
    }));
    return false;
  }
  try {
    socket.send(JSON.stringify(message));
  } catch (error) {
    logger.error('websocket.send_error', connectionMetadata(socket, {
      message_type: message?.type || 'unknown',
      error: error.message,
      action: 'Periksa koneksi WebSocket dan restart gateway jika koneksi sudah tidak aktif.',
    }));
    return false;
  }
  return true;
}

function gatewayTokenIsValid(token) {
  const expected = process.env.RFID_GATEWAY_TOKEN;
  return Boolean(expected && token && token === expected);
}

function readerCodeIsAllowed(readerCode) {
  const configured = String(process.env.RFID_READER_CODES || process.env.RFID_READER_CODE || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return configured.length === 0 || configured.includes(readerCode);
}

async function subscribeDashboard(socket, scanSessionId) {
  if (!scanSessionId || typeof scanSessionId !== 'string') return;
  socket.scanSessionIds.add(scanSessionId);
  logger.info('dashboard.scan_subscribed', connectionMetadata(socket, { scan_session_id: scanSessionId }));
  sendJson(socket, { type: 'subscription.started', scan_session_id: scanSessionId });
  try {
    const { getScanSession } = require('./rfidScanService');
    const session = await getScanSession(scanSessionId);
    if (session) sendJson(socket, {
      type: 'scan.session',
      scan_session_id: scanSessionId,
      status: session.status,
      expires_at: session.expires_at,
    });
  } catch (error) {
    console.error('Unable to send RFID scan session snapshot:', error.message);
  }
}

function broadcastToScanSession(scanSessionId, message) {
  for (const socket of dashboardConnections) {
    if (socket.scanSessionIds.has(scanSessionId)) sendJson(socket, message);
  }
}

function sendToReader(readerCode, message) {
  const socket = gatewayConnections.get(readerCode);
  if (!socket) {
    logger.warn('gateway.command_not_sent', {
      reader_code: readerCode,
      command: message.type,
      reason: 'gateway_not_connected',
      action: 'Hubungkan Orange Pi ke WebSocket /ws dengan reader_code yang sesuai sebelum memulai scan.',
    });
    return false;
  }
  const sent = sendJson(socket, message);
  if (sent) {
    logger.info('gateway.command_sent', connectionMetadata(socket, { command: message.type, scan_session_id: message.scan_session_id }));
  } else {
    logger.warn('gateway.command_not_sent', connectionMetadata(socket, {
      command: message.type,
      scan_session_id: message.scan_session_id,
      reason: 'socket_not_open',
      action: 'Gateway terdaftar tetapi socket sudah tidak terbuka. Tunggu reconnect Orange Pi.',
    }));
  }
  return sent;
}

async function handleGatewayMessage(socket, message) {
  if (message.type === 'reader.ready' || message.type === 'reader.status') {
    const status = message.type === 'reader.ready' ? 'ready' : message.status;
    if (message.type === 'reader.status' && !readerStatuses.has(status)) {
      sendJson(socket, { type: 'reader.error', code: 'invalid_reader_status', message: `Unsupported reader status: ${status}.` });
      logger.warn('gateway.status_rejected', connectionMetadata(socket, {
        status,
        reason: 'invalid_reader_status',
        action: 'Gunakan status connecting, ready, reading, stopped, error, atau offline.',
      }));
      return;
    }
    if (message.reader_code && message.reader_code !== socket.readerCode) {
      sendJson(socket, { type: 'reader.error', code: 'reader_code_mismatch', message: 'reader_code does not match the authenticated gateway.' });
      logger.warn('gateway.reader_code_mismatch', connectionMetadata(socket, {
        received_reader_code: message.reader_code,
        action: 'Gunakan reader_code yang sama dengan nilai pada pesan hello.',
      }));
      return;
    }
    logger.info(`gateway.${message.type}`, connectionMetadata(socket, { scan_session_id: message.scan_session_id, status }));
    if (message.scan_session_id) {
      const { markScanSessionActive } = require('./rfidScanService');
      await markScanSessionActive(message.scan_session_id, status);
      broadcastToScanSession(message.scan_session_id, { ...message, reader_code: socket.readerCode, status });
    }
    return;
  }

  if (message.type === 'rfid.detected') {
    const missingFields = ['scan_session_id', 'event_id', 'uid'].filter((field) => !message[field]);
    logger.info('rfid.event_received', connectionMetadata(socket, { scan_session_id: message.scan_session_id, event_id: message.event_id, uid: message.uid }));
    if (missingFields.length) {
      logger.warn('rfid.event_rejected', connectionMetadata(socket, {
        scan_session_id: message.scan_session_id,
        event_id: message.event_id,
        uid: message.uid,
        reason: 'missing_required_fields',
        missing_fields: missingFields,
        action: 'Kirim scan_session_id, event_id unik, dan uid pada setiap rfid.detected.',
      }));
      if (message.event_id && message.scan_session_id) {
        sendJson(socket, {
          type: 'rfid.ack',
          event_id: String(message.event_id),
          scan_session_id: String(message.scan_session_id),
          reader_code: socket.readerCode,
          status: 'rejected',
          code: 'invalid_event',
          message: 'RFID event requires scan_session_id, event_id, and uid.',
          processed_at: new Date().toISOString(),
        });
      } else {
        sendJson(socket, { type: 'reader.error', code: 'invalid_event', message: 'RFID event requires scan_session_id, event_id, and uid.' });
      }
      return;
    }
    if (message.observed_at && Number.isNaN(Date.parse(message.observed_at))) {
      logger.warn('rfid.event_rejected', connectionMetadata(socket, {
        scan_session_id: message.scan_session_id,
        event_id: message.event_id,
        uid: message.uid,
        reason: 'invalid_observed_at',
        action: 'Kirim observed_at dalam format timestamp ISO-8601 atau hilangkan field tersebut.',
      }));
      sendJson(socket, {
        type: 'rfid.ack',
        event_id: String(message.event_id),
        scan_session_id: String(message.scan_session_id),
        reader_code: socket.readerCode,
        status: 'rejected',
        code: 'invalid_observed_at',
        message: 'observed_at must be a valid ISO-8601 timestamp.',
        processed_at: new Date().toISOString(),
      });
      return;
    }
    const { processReaderEvent } = require('./rfidScanService');
    const ack = await processReaderEvent(message, socket.readerCode);
    if (ack) sendJson(socket, ack);
    return;
  }

  logger.warn('gateway.message_ignored', connectionMetadata(socket, {
    message_type: message.type || 'missing',
    action: 'Gunakan message type reader.ready, reader.status, atau rfid.detected.',
  }));
}

function init(server) {
  if (webSocketServer) return webSocketServer;
  webSocketServer = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const requestUrl = new URL(request.url, 'http://localhost');
    if (requestUrl.pathname !== '/ws') return;

    webSocketServer.handleUpgrade(request, socket, head, (ws) => {
      webSocketServer.emit('connection', ws, request);
    });
  });

  webSocketServer.on('connection', (socket, request) => {
    socket.connectionId = logger.requestId();
    socket.remoteIp = remoteAddress(request);
    socket.connectedAt = Date.now();
    socket.lastMessageAt = null;
    socket.lastMessageType = null;
    socket.lastPongAt = null;
    socket.role = null;
    socket.readerCode = null;
    socket.scanSessionIds = new Set();
    socket.isAlive = true;
    logger.info('websocket.connected', connectionMetadata(socket, {
      path: '/ws',
      action: 'Menunggu pesan hello dari hardware dalam waktu maksimal 10 detik.',
    }));
    socket.on('pong', () => {
      socket.isAlive = true;
      socket.lastPongAt = new Date().toISOString();
    });

    const helloTimeout = setTimeout(() => {
      if (!socket.role) {
        logger.warn('websocket.hello_timeout', connectionMetadata(socket, {
          timeout_ms: 10000,
          action: 'Kirim hello sebagai pesan pertama: role gateway, token, dan reader_code wajib diisi.',
        }));
        sendJson(socket, { type: 'error', code: 'hello_timeout', message: 'Send hello before using the WebSocket.' });
        socket.close(1008, 'Hello timeout');
      }
    }, 10000);

    socket.on('error', (error) => logger.error('websocket.error', connectionMetadata(socket, {
      error: error.message,
      action: 'Periksa koneksi jaringan dan log proses gateway di Orange Pi.',
    })));
    socket.on('close', (code, reason) => {
      clearTimeout(helloTimeout);
      dashboardConnections.delete(socket);
      const closeMetadata = connectionMetadata(socket, {
        close_code: code,
        close_reason: reason?.toString() || null,
        was_clean: code === 1000 || code === 1001,
        duration_ms: Date.now() - socket.connectedAt,
        last_message_type: socket.lastMessageType,
        last_message_at: socket.lastMessageAt,
        action: closeAction(code),
      });
      logger.warn('websocket.closed', closeMetadata);
      if (socket.readerCode && gatewayConnections.get(socket.readerCode) === socket) {
        gatewayConnections.delete(socket.readerCode);
        logger.warn('gateway.disconnected', closeMetadata);
        void (async () => {
          const { Op } = require('sequelize');
          const { RfidScanSession } = require('../models');
          const sessions = await RfidScanSession.findAll({ where: { reader_code: socket.readerCode, status: { [Op.in]: ['starting', 'active'] } } });
          for (const session of sessions) {
            broadcastToScanSession(session.id, { type: 'reader.status', scan_session_id: session.id, status: 'offline', message: 'Orange Pi gateway terputus.' });
          }
        })().catch((error) => console.error('Unable to close RFID scan sessions:', error.message));
      }
      if (socket.role === 'dashboard') logger.info('dashboard.disconnected', closeMetadata);
    });

    socket.on('message', async (raw) => {
      socket.lastMessageAt = new Date().toISOString();
      const rawText = raw.toString();
      let message;
      try {
        message = JSON.parse(rawText);
      } catch (error) {
        socket.lastMessageType = 'invalid_json';
        logger.warn('websocket.invalid_json', connectionMetadata(socket, {
          payload_bytes: Buffer.byteLength(rawText, 'utf8'),
          payload_preview: redactPayloadPreview(rawText),
          parser_error: error.message,
          action: 'Kirim satu frame JSON valid. Gunakan JSON.stringify/json.dumps, bukan str(dict), dan jangan kirim UID mentah.',
        }));
        sendJson(socket, { type: 'error', code: 'invalid_json', message: 'WebSocket message must be valid JSON.' });
        return;
      }

      socket.lastMessageType = typeof message?.type === 'string' ? message.type : typeof message;
      if (!message || typeof message !== 'object' || Array.isArray(message)) {
        logger.warn('websocket.invalid_message_shape', connectionMetadata(socket, {
          message_type: socket.lastMessageType,
          action: 'Kirim object JSON dengan field type, bukan string, angka, array, atau null.',
        }));
        sendJson(socket, { type: 'error', code: 'invalid_message', message: 'WebSocket message must be a JSON object.' });
        return;
      }

      if (!socket.role) {
        if (message.type !== 'hello') {
          logger.warn('websocket.hello_required', connectionMetadata(socket, {
            received_type: message.type || 'missing',
            action: 'Pesan pertama harus hello dengan role gateway, token, dan reader_code.',
          }));
          sendJson(socket, { type: 'error', code: 'hello_required', message: 'The first message must be hello.' });
          return;
        }

        logger.info('websocket.hello_received', connectionMetadata(socket, {
          requested_role: message.role || 'missing',
          requested_reader_code: message.reader_code || null,
          token_present: Boolean(message.token),
        }));

        if (message.role === 'gateway') {
          const rejection = !gatewayTokenIsValid(message.token)
            ? { code: 'INVALID_TOKEN', message: 'Gateway token tidak valid.' }
            : !message.reader_code
              ? { code: 'READER_CODE_REQUIRED', message: 'reader_code wajib diisi.' }
              : !readerCodeIsAllowed(String(message.reader_code))
                ? { code: 'UNKNOWN_READER', message: 'reader_code tidak terdaftar di backend.' }
                : null;
          if (rejection) {
            logger.warn('gateway.connection_rejected', connectionMetadata(socket, {
              reader_code: message.reader_code || null,
              reason: rejection.code,
              token_present: Boolean(message.token),
              action: rejectionAction(rejection.code),
            }));
            sendJson(socket, { type: 'hello.rejected', code: rejection.code, message: rejection.message });
            socket.close(1008, 'Invalid gateway credentials');
            return;
          }
          socket.role = 'gateway';
          socket.readerCode = String(message.reader_code);
          const previous = gatewayConnections.get(socket.readerCode);
          if (previous && previous !== socket) {
            logger.warn('gateway.connection_replaced', connectionMetadata(previous, {
              replacement_connection_id: socket.connectionId,
              reader_code: socket.readerCode,
              action: 'Hanya satu koneksi gateway aktif untuk setiap reader_code. Matikan proses gateway lama jika tidak diinginkan.',
            }));
            previous.close(1000, 'Replaced by a newer gateway connection');
          }
          gatewayConnections.set(socket.readerCode, socket);
          clearTimeout(helloTimeout);
          logger.info('gateway.connected', connectionMetadata(socket, {
            action: 'Handshake berhasil. Tunggu reader.start dari backend atau kirim reader.status untuk status perangkat.',
          }));
          sendJson(socket, { type: 'hello.accepted', role: 'gateway', reader_code: socket.readerCode });
          void require('./rfidScanService').resumeReaderSessions(socket.readerCode)
            .catch((error) => logger.error('scan.resume_failed', connectionMetadata(socket, { message: error.message })));
          return;
        }

        if (message.role === 'dashboard') {
          socket.role = 'dashboard';
          dashboardConnections.add(socket);
          clearTimeout(helloTimeout);
          logger.info('dashboard.authenticated', connectionMetadata(socket));
          sendJson(socket, { type: 'hello.accepted', role: 'dashboard' });
          if (message.scan_session_id) void subscribeDashboard(socket, message.scan_session_id);
          return;
        }

        logger.warn('websocket.invalid_role', connectionMetadata(socket, {
          requested_role: message.role || 'missing',
          action: 'Gunakan role gateway untuk Orange Pi atau dashboard untuk aplikasi web.',
        }));
        sendJson(socket, { type: 'error', code: 'invalid_role', message: 'Role must be gateway or dashboard.' });
        return;
      }

      if (socket.role === 'dashboard') {
        if (message.type === 'subscribe') void subscribeDashboard(socket, message.scan_session_id);
        if (message.type === 'unsubscribe') socket.scanSessionIds.delete(message.scan_session_id);
        return;
      }

      if (socket.role === 'gateway') {
        try {
          await handleGatewayMessage(socket, message);
        } catch (error) {
          console.error('RFID gateway event error:', error);
          if (message.scan_session_id) {
            broadcastToScanSession(message.scan_session_id, { type: 'scan.error', scan_session_id: message.scan_session_id, code: 'processing_error', message: 'Backend gagal memproses event RFID.' });
          }
        }
      }
    });
  });

  heartbeatTimer = setInterval(() => {
    for (const socket of webSocketServer.clients) {
      if (socket.isAlive === false) {
        logger.warn('websocket.heartbeat_timeout', connectionMetadata(socket, {
          last_pong_at: socket.lastPongAt,
          action: 'Koneksi tidak merespons heartbeat. Periksa jaringan atau restart gateway Orange Pi.',
        }));
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30000);
  heartbeatTimer.unref?.();
  webSocketServer.on('close', () => clearInterval(heartbeatTimer));

  return webSocketServer;
}

function isReaderConnected(readerCode) {
  return gatewayConnections.has(readerCode);
}

module.exports = {
  broadcastToScanSession,
  init,
  isReaderConnected,
  sendJson,
  sendToReader,
};
