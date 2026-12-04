import Foundation

/// A coding key made from any string, so a model can read the keys it knows and keep the rest.
struct DynamicKey: CodingKey {
    let stringValue: String
    var intValue: Int? { nil }
    init(_ s: String) { stringValue = s }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
}

/// Reads a model's keys. A known field that is present but can't be read (a newer build changed its
/// shape) is kept as raw JSON in `extras`, so saving the file doesn't lose it.
struct Reader {
    let c: KeyedDecodingContainer<DynamicKey>
    private(set) var unread: [String: JSONValue] = [:]

    init(_ decoder: Decoder) throws { c = try decoder.container(keyedBy: DynamicKey.self) }

    /// A field the file must have.
    func need<T: Decodable>(_ key: String) throws -> T { try c.decode(T.self, forKey: DynamicKey(key)) }

    /// A field that may be missing or unreadable (then it is nil, and unreadable data is kept).
    mutating func opt<T: Decodable>(_ key: String) -> T? {
        let k = DynamicKey(key)
        guard c.contains(k) else { return nil }
        if let value = try? c.decode(T.self, forKey: k) { return value }
        if let raw = try? c.decode(JSONValue.self, forKey: k) { unread[key] = raw }
        return nil
    }

    /// Every key not in `known`, plus known fields that couldn't be read, to be written back unchanged.
    func extras(_ known: Set<String>) throws -> [String: JSONValue] {
        var out = unread
        for k in c.allKeys where !known.contains(k.stringValue) { out[k.stringValue] = try c.decode(JSONValue.self, forKey: k) }
        return out
    }
}

/// Writes a model's keys, then its extras for any key the model didn't write itself.
struct Writer {
    private var c: KeyedEncodingContainer<DynamicKey>
    private var written: Set<String> = []

    init(_ encoder: Encoder) { c = encoder.container(keyedBy: DynamicKey.self) }

    mutating func put<T: Encodable>(_ key: String, _ value: T?) throws {
        guard let value else { return }
        try c.encode(value, forKey: DynamicKey(key))
        written.insert(key)
    }

    mutating func putExtras(_ extra: [String: JSONValue]) throws {
        for (k, v) in extra where !written.contains(k) { try c.encode(v, forKey: DynamicKey(k)) }
    }
}

extension JSONValue {
    /// Decodes a model out of an already-parsed value (used to skip unusable list entries).
    func decoded<T: Decodable>(_ type: T.Type) -> T? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }
}

/// Decodes a list leniently: entries that can't be read are dropped, as the Windows app does.
func lenientList<T: Decodable>(_ c: Reader, _ key: String, as: T.Type) throws -> [T] {
    let raw: [JSONValue] = try c.need(key)
    return raw.compactMap { $0.decoded(T.self) }
}
