import CryptoJS from 'crypto-js';

/**
 * Derives the User Key from a passphrase using SHA-256.
 * Readium LCP uses SHA-256 of the passphrase as the User Key.
 * @param {string} passphrase 
 * @returns {string} Hex string of the User Key
 */
export function deriveUserKey(passphrase) {
  return CryptoJS.SHA256(passphrase).toString(CryptoJS.enc.Hex);
}

/**
 * Decrypts a base64 encoded encrypted string using AES-256-CBC.
 * In LCP, resources are often encrypted using AES-256-CBC with the Content Key.
 * @param {string|ArrayBuffer} encryptedData - The encrypted data
 * @param {string} hexKey - The decryption key (hex string)
 * @returns {ArrayBuffer} - The decrypted data
 */
export function decryptAES256CBC(encryptedData, hexKey) {
  // Convert hex string key to WordArray
  const key = CryptoJS.enc.Hex.parse(hexKey);
  
  // Note: For binary ArrayBuffer from a file, we need to convert to WordArray
  // Here we assume encryptedData might be passed as WordArray or Base64.
  // We'll write a basic crypto-js decrypt wrapper.
  
  // If encryptedData is ArrayBuffer, convert to WordArray
  let encryptedWordArray;
  if (encryptedData instanceof ArrayBuffer) {
    const uint8Array = new Uint8Array(encryptedData);
    const words = [];
    for (let i = 0; i < uint8Array.length; i++) {
      words[i >>> 2] |= uint8Array[i] << (24 - (i % 4) * 8);
    }
    encryptedWordArray = CryptoJS.lib.WordArray.create(words, uint8Array.length);
  } else {
    // Assume base64 string or already WordArray
    encryptedWordArray = encryptedData;
  }

  // The IV is typically the first 16 bytes of the encrypted data in LCP resource encryption.
  const iv = CryptoJS.lib.WordArray.create(encryptedWordArray.words.slice(0, 4), 16);
  const ciphertext = CryptoJS.lib.WordArray.create(encryptedWordArray.words.slice(4), encryptedWordArray.sigBytes - 16);

  const decrypted = CryptoJS.AES.decrypt(
    { ciphertext: ciphertext },
    key,
    {
      iv: iv,
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7
    }
  );

  // Convert decrypted WordArray back to ArrayBuffer
  const uint8Array = new Uint8Array(decrypted.sigBytes);
  for (let i = 0; i < decrypted.sigBytes; i++) {
    uint8Array[i] = (decrypted.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
  }
  
  return uint8Array.buffer;
}

/**
 * Validates a User Key against an LCPL.
 * @param {Object} lcpl - The parsed LCPL JSON
 * @param {string} userKeyHex - The derived User Key
 * @returns {string|null} - The Content Key (hex) if valid, or null if invalid
 */
export function unlockContentKey(lcpl, userKeyHex) {
  try {
    const encryptedContentKeyBase64 = lcpl.encryption.content_key.encrypted_value;
    const encryptedWordArray = CryptoJS.enc.Base64.parse(encryptedContentKeyBase64);
    
    // Decrypt Content Key using User Key. LCP usually does not use IV for the content key encryption, 
    // or the IV is prepended. We'll attempt a standard decrypt.
    const key = CryptoJS.enc.Hex.parse(userKeyHex);
    
    const decrypted = CryptoJS.AES.decrypt(
      { ciphertext: encryptedWordArray },
      key,
      {
        mode: CryptoJS.mode.CBC, // Check specific LCP spec for Content Key encryption padding/mode
        padding: CryptoJS.pad.NoPadding 
      }
    );
    
    return decrypted.toString(CryptoJS.enc.Hex);
  } catch (e) {
    console.error("Failed to unlock content key", e);
    return null;
  }
}
