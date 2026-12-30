// The browser owns scheduling and a scratch buffer. All game state lives in Blood.
const commands = ['More', 'Options', 'New', 'Cancel']
const decoder = new TextDecoder('utf-8', { fatal: true })
const searchBatchesPerFrame = 256 // 4096 nodes at 16 nodes per Wasm call.

function isSquare(value) {
  return Number.isInteger(value) && value >= 0 && value < 64
}

export async function createEngine(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes)
  const wasm = instance.exports
  wasm.__wasm_call_ctors?.()

  function allocate(size) {
    const pointer = wasm.blood_alloc(size, 16) >>> 0
    if (!pointer) throw new Error(`Could not allocate ${size} bytes for Rook state`)
    return pointer
  }

  let capacity = 2048
  let buffer = allocate(capacity)
  let handle = wasm.rook_create()
  const maxSaveBytes = wasm.rook_save_limit() >>> 0

  function game() {
    if (handle === null) throw new Error('Rook engine has been disposed')
    return handle
  }

  function reserve(size) {
    if (size <= capacity) return
    const next = Math.max(capacity * 2, size)
    const replacement = allocate(next)
    wasm.blood_free(buffer, capacity)
    buffer = replacement
    capacity = next
  }

  function read(method, limit) {
    const current = game()
    let size = method(current, buffer, capacity) >>> 0
    if (size > limit) throw new Error(`Rook returned ${size} bytes for a ${limit}-byte result`)
    if (size > capacity) {
      reserve(size)
      const written = method(current, buffer, capacity) >>> 0
      if (written !== size) throw new Error(`Rook result changed size from ${size} to ${written}`)
    }
    // Any Wasm allocation can replace the underlying ArrayBuffer.
    return new Uint8Array(wasm.memory.buffer, buffer, size)
  }

  function copySave(data) {
    if (!(data instanceof Uint8Array) || !data.length || data.length > maxSaveBytes) return false
    reserve(data.length)
    new Uint8Array(wasm.memory.buffer, buffer, data.length).set(data)
    return true
  }

  return {
    maxSaveBytes,

    state() {
      return JSON.parse(decoder.decode(read(wasm.rook_state, 0xffffffff)))
    },

    save() {
      const bytes = read(wasm.rook_save, maxSaveBytes)
      return bytes.length ? bytes.slice() : null
    },

    canRestore(data) {
      game()
      return copySave(data) && Boolean(wasm.rook_validate_save(buffer, data.length))
    },

    restore(data) {
      const current = game()
      return copySave(data) && Boolean(wasm.rook_restore(current, buffer, data.length))
    },

    move(from, to, promotion = '') {
      if (!isSquare(from) || !isSquare(to)) return false
      if (typeof promotion !== 'string' || !/^[a-z]?$/i.test(promotion)) return false
      const letter = promotion ? promotion.toUpperCase().charCodeAt(0) : 0
      return Boolean(wasm.rook_move(game(), from, to, letter))
    },

    choose(index) {
      if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) return false
      return Boolean(wasm.rook_choose(game(), index))
    },

    command(name) {
      const id = commands.indexOf(name)
      return id !== -1 && Boolean(wasm.rook_command(game(), id))
    },

    step() {
      // Match the native 4 ms / 4096 node slice. This target has no clock,
      // so sample performance.now() between Blood's 16-node batches.
      let now = performance.now()
      const until = now + 4
      for (let batch = 0; batch < searchBatchesPerFrame && now < until; batch++) {
        const result = wasm.rook_step(game(), now)
        if (result !== 1) return result === 2
        now = performance.now()
      }
      return false
    },

    undo() {
      return Boolean(wasm.rook_undo(game()))
    },

    dispose() {
      if (handle === null) return
      wasm.rook_dispose(handle)
      wasm.blood_free(buffer, capacity)
      handle = null
    },
  }
}
