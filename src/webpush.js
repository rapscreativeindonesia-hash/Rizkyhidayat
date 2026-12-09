import { createECDH, createHmac, createCipheriv, randomBytes } from "node:crypto";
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
export async function vapidAuthorization(key,endpoint,subject,now=Date.now()){
 const encode=value=>Buffer.from(JSON.stringify(value),"utf8").toString("base64url");
 const unsigned=encode({typ:"JWT",alg:"ES256"})+"."+encode({aud:new URL(endpoint).origin,exp:Math.floor(now/1000)+43200,sub:subject});
 const publicBytes=Buffer.from(key.publicKey,"base64url"),d=Buffer.from(key.privateJwk?.d||"","base64url");
 if(publicBytes.length!==65||publicBytes[0]!==4||d.length!==32)throw Error("VAPID stored key has invalid length");
 const x=publicBytes.subarray(1,33).toString("base64url"),y=publicBytes.subarray(33,65).toString("base64url");
 const algorithm={name:"ECDSA",namedCurve:"P-256"},signatureAlgorithm={name:"ECDSA",hash:"SHA-256"};
 let signingKey;
 try{signingKey=await crypto.subtle.importKey("jwk",{kty:"EC",crv:"P-256",x,y,d:d.toString("base64url"),ext:true,key_ops:["sign"]},algorithm,false,["sign"]);}
 catch{
  const pkcs8=Buffer.concat([Buffer.from("308187020100301306072a8648ce3d020106082a8648ce3d030107046d306b0201010420","hex"),d,Buffer.from("a144034200","hex"),publicBytes]);
  signingKey=await crypto.subtle.importKey("pkcs8",pkcs8,algorithm,false,["sign"]);
 }
 const bytes=new TextEncoder().encode(unsigned);
 const signature=new Uint8Array(await crypto.subtle.sign(signatureAlgorithm,signingKey,bytes));
 if(signature.length!==64)throw Error("Invalid ES256 signature length");
 const verifyingKey=await crypto.subtle.importKey("raw",publicBytes,algorithm,false,["verify"]);
 if(!await crypto.subtle.verify(signatureAlgorithm,verifyingKey,signature,bytes))throw Error("VAPID public and private key mismatch");
 return "vapid t="+unsigned+"."+Buffer.from(signature).toString("base64url")+", k="+key.publicKey;
}
