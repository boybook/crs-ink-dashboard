import assert from 'node:assert/strict'
import test from 'node:test'
import { redactSensitive } from '../src/utils/redact.js'

test('sensitive values are removed from provider error details', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0LXVzZXIifQ.fake_signature_value'
  const message = [
    'Authorization: Bearer fake-access-token',
    'Cookie: session_id=fake-cookie',
    'token=plain-token',
    '"refreshToken":"json-token"',
    'https://relay.example/error?session=abc123&reason=expired',
    `jwt=${jwt}`,
    'key=visible-context'
  ].join('\n')

  const redacted = redactSensitive(message)

  for (const secret of [
    'fake-access-token',
    'fake-cookie',
    'plain-token',
    'json-token',
    'abc123',
    jwt
  ]) {
    assert.doesNotMatch(redacted, new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
  assert.match(redacted, /reason=expired/)
  assert.match(redacted, /key=visible-context/)
  assert.ok(redacted.match(/\[REDACTED\]/g).length >= 6)
})
