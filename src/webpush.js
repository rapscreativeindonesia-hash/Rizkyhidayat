import { createECDH, createHmac, createCipheriv, createPrivateKey, sign, randomBytes } from "node:crypto";
import { Buffer } from "node:buffer";

function hkdf32(ikm,salt,info,len){
 const prk=createHmac("sha256",salt).update(ikm).digest();
 return createHmac("sha256",prk).update(info).update(Buffer.from([1])).digest().subarray(0,len);
}
export function encryptWebPush(subscription,payload,ephemeralPrivateKey=null,saltOverride=null){
 const ua=Buffer.from(subscription.keys.p256dh,"base64url"),auth=Buffer.from(subscription.keys.auth,"base64url");
 if(ua.length!==65||ua[0]!==4||auth.length!==16)throw Error("Invalid subscription key lengths");
 const ephemeral=createECDH("prime256v1");
 if(ephemeralPrivateKey)ephemeral.setPrivateKey(ephemeralPrivateKey);else ephemeral.generateKeys();
 const pub=ephemeral.getPublicKey(),shared=ephemeral.computeSecret(ua);
 const ikm=hkdf32(shared,auth,Buffer.concat([Buffer.from("WebPush: info\0"),ua,pub]),32);
 const salt=saltOverride||randomBytes(16);
 const cek=hkdf32(ikm,salt,Buffer.from("Content-Encoding: aes128gcm\0"),16);
 const iv=hkdf32(ikm,salt,Buffer.from("Content-Encoding: nonce\0"),12);
 const plain=Buffer.concat([Buffer.from(JSON.stringify(payload),"utf8"),Buffer.from([2])]);
 if(plain.length>3993)throw Error("Push payload too large");
 const cipher=createCipheriv("aes-128-gcm",cek,iv);
 const encrypted=Buffer.concat([cipher.update(plain),cipher.final(),cipher.getAuthTag()]);
 const header=Buffer.alloc(21);salt.copy(header);header.writeUInt32BE(4096,16);header[20]=pub.length;
 return Buffer.concat([header,pub,encrypted]);
}
export function vapidAuthorization(key,endpoint,subject,now=Date.now()){
 const encode=value=>Buffer.from(JSON.stringify(value),"utf8").toString("base64url");
 const unsigned=encode({typ:"JWT",alg:"ES256"})+"."+encode({aud:new URL(endpoint).origin,exp:Math.floor(now/1000)+43200,sub:subject});
 const privateKey=createPrivateKey({key:{kty:"EC",crv:"P-256",x:key.privateJwk.x,y:key.privateJwk.y,d:key.privateJwk.d},format:"jwk"});
 const signature=sign("sha256",Buffer.from(unsigned,"ascii"),{key:privateKey,dsaEncoding:"ieee-p1363"});
 if(signature.length!==64)throw Error("Invalid ES256 signature length");
 return "vapid t="+unsigned+"."+signature.toString("base64url")+", k="+key.publicKey;
}
