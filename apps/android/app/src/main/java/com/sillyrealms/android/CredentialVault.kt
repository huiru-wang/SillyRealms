package com.sillyrealms.android

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class CredentialVault(context: Context) {
    private val prefs = context.getSharedPreferences("model-credentials", Context.MODE_PRIVATE)
    private val alias = "sr-next-models-v1"

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create) { "设备凭据不可用" }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        return generator.generateKey()
    }

    private fun read(ref: String): String? {
        val packed = prefs.getString(ref, null)?.let { Base64.decode(it, Base64.NO_WRAP) } ?: return null
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, packed, 0, 12))
        cipher.updateAAD(ref.toByteArray())
        return cipher.doFinal(packed, 12, packed.size - 12).toString(Charsets.UTF_8)
    }

    fun reply(request: JSONObject): JSONObject {
        val result = JSONObject().put("type", "result").put("id", request.getLong("id"))
        return try {
            val ref = request.getString("ref")
            require(ref.matches(Regex("sr:[a-f0-9]{64}:[^:]+:[^:]+")))
            when (request.getString("method")) {
                "get" -> result.put("value", read(ref) ?: JSONObject.NULL)
                "has" -> result.put("value", read(ref) != null)
                "set" -> {
                    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                    cipher.init(Cipher.ENCRYPT_MODE, key(true))
                    cipher.updateAAD(ref.toByteArray())
                    val packed = cipher.iv + cipher.doFinal(request.getString("secret").toByteArray())
                    check(prefs.edit().putString(ref, Base64.encodeToString(packed, Base64.NO_WRAP)).commit())
                }
                "delete" -> check(prefs.edit().remove(ref).commit())
                else -> error("unknown credential operation")
            }
            result
        } catch (_: Exception) { result.put("failed", true) }
    }
}
