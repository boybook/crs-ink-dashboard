function timestamp() {
  return new Date().toISOString()
}

export const logger = {
  info(message) {
    process.stdout.write(`[${timestamp()}] ${message}\n`)
  },
  warn(message) {
    process.stderr.write(`[${timestamp()}] WARN ${message}\n`)
  },
  error(message) {
    process.stderr.write(`[${timestamp()}] ERROR ${message}\n`)
  },
  debug(message) {
    if (!['1', 'true', 'yes'].includes(String(process.env.CRS_INK_VERBOSE || '').toLowerCase())) {
      return
    }
    process.stderr.write(`[${timestamp()}] DEBUG ${message}\n`)
  }
}
