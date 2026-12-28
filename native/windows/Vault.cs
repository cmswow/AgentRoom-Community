using System.Security.Cryptography;
using System.Text;

namespace AgentRoom;

internal sealed class AppError(string message) : Exception(message);

internal sealed class Vault(string directory)
{
    internal static readonly string[] Providers = ["openai", "gemini", "meta", "anthropic"];

    internal static string Provider(string name) => Providers.Contains(name)
        ? name : throw new AppError("지원하는 제공사를 선택해 주세요.");

    internal static string ValidKey(string value)
    {
        string key = value.Trim();
        if (key.Length is < 8 or > 4096 || key.Any(c => c is < '!' or > '~'))
            throw new AppError("API 키의 길이와 공백을 확인해 주세요.");
        return key;
    }

    internal string? ReadSession() => Read("community-server");
    internal void SaveSession(string data) => Write("community-server", data);
    internal void ForgetSession() => File.Delete(FileName("community-server"));
    internal string? Load() => Read("conversation");
    internal void Save(string value) => Write("conversation", value);
    internal string? Key(string name) => Read(Provider(name));
    internal void Put(string name, string value) => Write(Provider(name), ValidKey(value));
    internal void Delete(string name) => File.Delete(FileName(Provider(name)));
    internal Dictionary<string, string> Summary()
    {
        var summary = new Dictionary<string, string>();
        foreach (string name in Providers)
            if (Key(name) is string key) summary[name] = key[^4..];
        return summary;
    }

    private string FileName(string name) => Path.Combine(directory, name + ".dpapi");
    private static byte[] Scope(string name) => Encoding.UTF8.GetBytes("AgentRoomCommunity/v1/" + name);

    private string? Read(string name)
    {
        byte[] bytes;
        try { bytes = File.ReadAllBytes(FileName(name)); }
        catch (FileNotFoundException) { return null; }
        byte[] plain = ProtectedData.Unprotect(bytes, Scope(name), DataProtectionScope.CurrentUser);
        try { return Encoding.UTF8.GetString(plain); }
        finally { CryptographicOperations.ZeroMemory(plain); }
    }

    private void Write(string name, string value)
    {
        byte[] plain = Encoding.UTF8.GetBytes(value);
        byte[] encoded;
        try { encoded = ProtectedData.Protect(plain, Scope(name), DataProtectionScope.CurrentUser); }
        finally { CryptographicOperations.ZeroMemory(plain); }
        string file = FileName(name);
        string temp = file + ".tmp";
        try
        {
            using (var output = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                output.Write(encoded);
                output.Flush(true);
            }
            File.Move(temp, file, overwrite: true);
        }
        finally { File.Delete(temp); }
    }
}
