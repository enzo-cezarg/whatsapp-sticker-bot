const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  Browsers,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
  normalizeMessageContent,
  getContentType
} = require('@whiskeysockets/baileys')

const P = require('pino')
const QRCode = require('qrcode')
const sharp = require('sharp')
const ffmpeg = require('fluent-ffmpeg')
const ffmpegPath = require('ffmpeg-static')
const fs = require('fs')
const path = require('path')
const os = require('os')
require('dotenv').config()

ffmpeg.setFfmpegPath(ffmpegPath)

let reconnecting = false

const GRUPO_PERMITIDO = process.env.GRUPO_PERMITIDO || null
const AUTH_DIR = process.env.AUTH_DIR || './auth_info'

if (!GRUPO_PERMITIDO) {
  console.log('GRUPO_PERMITIDO não configurado. O bot vai conectar e listar os grupos, mas não vai responder mensagens.')
}

function canReplyHere(jid) {
  if (!GRUPO_PERMITIDO) return false
  return jid === GRUPO_PERMITIDO
}

function tempFile(ext) {
  return path.join(
    os.tmpdir(),
    `sticker-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`
  )
}

const IMAGE_FIT_WHEN_WIDE = 'contain' // para imagem muito larga
const IMAGE_FIT_DEFAULT = 'cover'      // para o resto
const MAX_WIDTH_WHEN_WIDE = 640        // opcional, para evitar zoom enorme

async function imageToSticker(buffer) {
  const { width, height } = await sharp(buffer).metadata()
  const isWide = width > 2.5 * height

  let fit = isWide ? IMAGE_FIT_WHEN_WIDE : IMAGE_FIT_DEFAULT
  let widthTarget = 512
  let heightTarget = 512

  if (isWide) {
    // para imagens muito largas, prioriza largura máxima mas não deixa esticar doido
    widthTarget = Math.min(512, MAX_WIDTH_WHEN_WIDE)
    heightTarget = 512
    // fit já está como 'contain'
  }

  return sharp(buffer)
    .resize(widthTarget, heightTarget, {
      fit,
      position: 'center',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    })
    .webp({ quality: 80 })
    .toBuffer()
}

async function videoToAnimatedSticker(buffer) {
  const input = tempFile('mp4')
  const output = tempFile('webp')

  await fs.promises.writeFile(input, buffer)

  try {
    await new Promise((resolve, reject) => {
      ffmpeg(input)
        .inputOptions(['-t 6'])
        .outputOptions([
          '-vcodec libwebp',
          '-vf fps=12,scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000',
          '-loop 0',
          '-preset default',
          '-an',
          '-vsync 0'
        ])
        .format('webp')
        .save(output)
        .on('end', resolve)
        .on('error', reject)
    })

    return await fs.promises.readFile(output)
  } finally {
    await fs.promises.unlink(input).catch(() => { })
    await fs.promises.unlink(output).catch(() => { })
  }
}

async function startBot() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR)
  const { version } = await fetchLatestBaileysVersion()

  const sock = makeWASocket({
    auth: state,
    logger: P({ level: 'silent' }),
    browser: Browsers.ubuntu('Firefox'),
    version,
    syncFullHistory: false,
    markOnlineOnConnect: false,
    fireInitQueries: true
  })

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update
    const statusCode = lastDisconnect?.error?.output?.statusCode

    console.log(new Date().toISOString(), {
      connection,
      temQR: !!qr,
      statusCode,
      erro: lastDisconnect?.error?.message
    })

    if (qr) {
      console.log(await QRCode.toString(qr, { type: 'terminal', small: true }))
      console.log('Escaneie o QR acima.')
    }

    if (connection === 'open') {
      console.log('Bot conectado com sucesso!')
      reconnecting = false

      if (!GRUPO_PERMITIDO) {
        try {
          const grupos = await sock.groupFetchAllParticipating()
          console.log('GRUPO_PERMITIDO não definido.')
          console.log('=== GRUPOS DISPONÍVEIS ===')

          for (const [jid, meta] of Object.entries(grupos)) {
            console.log(`${meta.subject || 'Sem nome'} -> ${jid}`)
          }

          console.log('Copie um ID acima e coloque no .env como GRUPO_PERMITIDO')
        } catch (err) {
          console.error('Erro ao listar grupos:', err?.message || err)
        }
      }

      return
    }

    if (connection === 'close') {
      if (statusCode === DisconnectReason.loggedOut) {
        console.log('Sessão inválida. Apague ./auth_info e autentique novamente.')
        return
      }

      if (!reconnecting) {
        reconnecting = true
        console.log('Conexão fechada. Reconectando em 3s...')
        setTimeout(() => startBot(), 3000)
      }
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return

    const msg = messages[0]
    if (!msg?.message) return

    const jid = msg.key.remoteJid
    if (!canReplyHere(jid)) return

    const content = normalizeMessageContent(msg.message)
    if (!content) return

    const messageType = getContentType(content)

    if (messageType === 'stickerMessage') return

    const isImage = messageType === 'imageMessage'
    const isVideo = messageType === 'videoMessage'

    if (!isImage && !isVideo) return

    try {
      const buffer = await downloadMediaMessage(
        msg,
        'buffer',
        {},
        {
          logger: P({ level: 'silent' }),
          reuploadRequest: sock.updateMediaMessage
        }
      )

      let sticker

      if (isImage) {
        sticker = await imageToSticker(buffer)
      } else {
        sticker = await videoToAnimatedSticker(buffer)
      }

      await sock.sendMessage(jid, { sticker }, { quoted: msg })
      console.log('Figurinha enviada para', jid, 'fromMe:', msg.key.fromMe)
    } catch (error) {
      console.error('Erro ao processar mídia:', error?.message || error)
    }
  })
}

startBot()