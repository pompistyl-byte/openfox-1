import { describe, it, expect } from 'vitest'
import http from 'node:http'
import net from 'node:net'
import { safeFetch } from './safe-fetch.js'

async function listen(server: http.Server | net.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as net.AddressInfo
  return `http://127.0.0.1:${port}`
}

describe('safeFetch', () => {
  it('returns the body of a normal response', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('hello')
    })
    const url = await listen(server)
    try {
      const response = await safeFetch(url, { policy: 'loopback' })
      expect(response.status).toBe(200)
      expect(await response.text()).toBe('hello')
    } finally {
      server.close()
    }
  })

  it('does not throw on bodyless statuses (204, 304)', async () => {
    for (const status of [204, 304]) {
      const server = http.createServer((_req, res) => {
        res.writeHead(status)
        res.end()
      })
      const url = await listen(server)
      try {
        const response = await safeFetch(url, { policy: 'loopback' })
        expect(response.status).toBe(status)
      } finally {
        server.close()
      }
    }
  })

  it('settles when the socket dies mid-body', async () => {
    const server = net.createServer((socket) => {
      socket.write('HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\npartial')
      setTimeout(() => socket.destroy(), 20)
    })
    const url = await listen(server)
    try {
      const outcome = await Promise.race([
        safeFetch(url, { policy: 'loopback' }).then(
          () => 'resolved',
          () => 'rejected',
        ),
        new Promise((resolve) => setTimeout(() => resolve('hung'), 2000)),
      ])
      expect(outcome).toBe('rejected')
    } finally {
      server.close()
    }
  })
})
