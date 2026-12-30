// The browser owns scheduling and a scratch buffer. All game state lives in Blood.
const commands = ['More', 'Options', 'New', 'Cancel']
const decoder = new TextDecoder('utf-8', { fatal: true })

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

  function game() {
    if (handle === null) throw new Error('Rook engine has been disposed')
    return handle
  }

  return {
    state() {
      let size = wasm.rook_state(game(), buffer, capacity) >>> 0
      if (size > capacity) {
        const next = Math.max(capacity * 2, size)
        const replacement = allocate(next)
        wasm.blood_free(buffer, capacity)
        buffer = replacement
        capacity = next
        size = wasm.rook_state(game(), buffer, capacity) >>> 0
      }
      // Any Wasm allocation can replace the underlying ArrayBuffer.
      const snapshot = new Uint8Array(wasm.memory.buffer, buffer, size)
      return JSON.parse(decoder.decode(snapshot))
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
      // Match the native 4 ms / 1024 node slice. This target has no clock,
      // so sample performance.now() between Blood's 16-node batches.
      let now = performance.now()
      const until = now + 4
      for (let batch = 0; batch < 64 && now < until; batch++) {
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
