package app.agentroom.community;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/** The pairing and chat queues use separate files and independent Keystore aliases. */
final class Vault {
    private static final String STORE = "AndroidKeyStore";
    private static final String STATE = "state";
    private static final String PHONE = "phone";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final String[] PROVIDERS = {"openai", "gemini", "meta", "anthropic"};
    private final File directory;
    private boolean stateLoaded;

    Vault(Context context) {
        directory = context.getNoBackupFilesDir();
    }

    private SecretKey key(String name, boolean create) throws GeneralSecurityException, java.io.IOException {
        String alias = "agentroom.community.v1." + (STATE.equals(name) || PHONE.equals(name) ? name : "credentials");
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(alias, null);
        if (existing != null) return existing;
        if (!create) throw new GeneralSecurityException();
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(new KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private AtomicFile file(String name) {
        return new AtomicFile(new File(directory, "sealed-" + name + ".v1"));
    }

    private String read(String name) throws Exception {
        AtomicFile source = file(name);
        byte[] sealed;
        try {
            sealed = source.readFully();
        } catch (FileNotFoundException missing) {
            if (source.getBaseFile().exists()) throw missing;
            return null;
        }
        if (sealed.length < 12 + 16) throw new GeneralSecurityException();
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key(name, false), new GCMParameterSpec(128, sealed, 0, 12));
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        byte[] bytes = cipher.doFinal(sealed, 12, sealed.length - 12);
        try {
            return new String(bytes, StandardCharsets.UTF_8);
        } finally {
            Arrays.fill(bytes, (byte) 0);
        }
    }

    private void write(String name, String value) throws Exception {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key(name, true));
        cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        if (iv.length != 12) throw new GeneralSecurityException();
        byte[] input = value.getBytes(StandardCharsets.UTF_8);
        byte[] sealed;
        try {
            sealed = cipher.doFinal(input);
        } finally {
            Arrays.fill(input, (byte) 0);
        }
        AtomicFile destination = file(name);
        FileOutputStream output = destination.startWrite();
        try {
            output.write(iv);
            output.write(sealed);
            output.getFD().sync();
            destination.finishWrite(output);
        } catch (Exception failure) {
            destination.failWrite(output);
            throw failure;
        }
    }

    String load() throws Exception {
        stateLoaded = false;
        String value = read(STATE);
        stateLoaded = true;
        return value;
    }

    void save(String value) throws Exception {
        // A decryption failure must never be followed by an automatic empty-state overwrite.
        if (!stateLoaded) throw new IllegalStateException();
        write(STATE, value);
    }

    JSONObject phoneSession() throws Exception {
        String value = read(PHONE);
        return value == null ? null : new JSONObject(value);
    }

    void savePhoneSession(String url, String token) throws Exception {
        write(PHONE, new JSONObject().put("url", url).put("token", token).toString());
    }

    void forgetPhoneSession() throws Exception {
        AtomicFile session = file(PHONE);
        session.delete();
        if (session.getBaseFile().exists()) throw new java.io.IOException();
    }

    private static String providerName(String id) {
        for (String valid : PROVIDERS) if (valid.equals(id)) return "provider-" + valid;
        throw new IllegalArgumentException();
    }

    static String validateKey(String key) {
        if (key == null || !key.matches("[!-~]{8,8192}")) throw new IllegalArgumentException();
        return key;
    }

    String apiKey(String id) throws Exception {
        return read(providerName(id));
    }

    void putKey(String id, String value) throws Exception {
        write(providerName(id), validateKey(value.trim()));
    }

    void deleteKey(String id) throws Exception {
        AtomicFile destination = file(providerName(id));
        destination.delete();
        if (destination.getBaseFile().exists()) throw new java.io.IOException();
    }

    JSONObject summary() throws Exception {
        JSONObject result = new JSONObject();
        for (String provider : PROVIDERS) {
            String value = apiKey(provider);
            if (value != null) result.put(provider, value.substring(value.length() - 4));
        }
        return result;
    }
}
