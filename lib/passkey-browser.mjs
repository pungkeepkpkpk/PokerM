const decode = value => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function browserOptions(options, register) {
  const parse = register ? PublicKeyCredential.parseCreationOptionsFromJSON : PublicKeyCredential.parseRequestOptionsFromJSON;
  if (parse) return parse.call(PublicKeyCredential, options);
  const publicKey = { ...options, challenge: decode(options.challenge) };
  if (register) publicKey.user = { ...options.user, id: decode(options.user.id) };
  for (const key of ['excludeCredentials', 'allowCredentials']) {
    if (options[key]) publicKey[key] = options[key].map(item => ({ ...item, id: decode(item.id) }));
  }
  return publicKey;
}

function credentialJSON(credential) {
  if (credential.toJSON) return credential.toJSON();
  const response = credential.response;
  const serialized = {};
  for (const key of ['clientDataJSON', 'attestationObject', 'authenticatorData', 'signature', 'userHandle']) {
    if (response[key]) serialized[key] = encode(response[key]);
  }
  if (response.getTransports) serialized.transports = response.getTransports();
  return {
    id: credential.id, rawId: encode(credential.rawId), type: credential.type,
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(), response: serialized,
  };
}

export async function usePasskey(api, register) {
  if (!window.PublicKeyCredential || !navigator.credentials) throw Error('เบราว์เซอร์นี้ยังใช้ Passkey ไม่ได้');
  const operation = register ? 'register' : 'login';
  const options = await api('passkey/' + operation + '-options', {});
  let credential;
  try {
    credential = await navigator.credentials[register ? 'create' : 'get']({ publicKey: browserOptions(options, register) });
  } catch (error) {
    if (error.name === 'NotAllowedError') throw Error('ยกเลิกหรือไม่พบ Passkey สำหรับเว็บนี้');
    throw Error('อุปกรณ์นี้ยืนยัน Passkey ไม่สำเร็จ ลองใช้เบราว์เซอร์หลักของเครื่อง');
  }
  if (!credential) throw Error('ไม่พบ Passkey สำหรับเว็บนี้');
  await api('passkey/' + operation + '-finish', { credential: credentialJSON(credential) });
}
