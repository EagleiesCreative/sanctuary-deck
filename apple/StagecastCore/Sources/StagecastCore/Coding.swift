import Foundation

/// A coding key made from any string, so a model can read the keys it knows and keep the rest.
struct DynamicKey: CodingKey {
    let stringValue: String
    var intValue: Int? { nil }
    init(_ s: String) { stringValue = s }
    init?(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
}

extension KeyedDecodingContainer where K == DynamicKey {
    /// A field the file must have.
    func need<T: Decodable>(_ key: String) throws -> T { try decode(T.self, forKey: DynamicKey(key)) }
    /// A field that may be missing or have the wrong type (then it is treated as missing).
    func opt<T: Decodable>(_ key: String) -> T? { (try? decodeIfPresent(T.self, forKey: DynamicKey(key))) ?? nil }
    /// Every key not in `known`, kept so it can be written back unchanged.
    func extras(_ known: Set<String>) throws -> [String: JSONValue] {
        var out: [String: JSONValue] = [:]
        for k in allKeys where !known.contains(k.stringValue) { out[k.stringValue] = try decode(JSONValue.self, forKey: k) }
        return out
    }
}

extension KeyedEncodingContainer where K == DynamicKey {
    mutating func put<T: Encodable>(_ key: String, _ value: T?) throws {
        if let value { try encode(value, forKey: DynamicKey(key)) }
    }
    mutating func putExtras(_ extra: [String: JSONValue], known: Set<String>) throws {
        for (k, v) in extra where !known.contains(k) { try encode(v, forKey: DynamicKey(k)) }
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
func lenientList<T: Decodable>(_ c: KeyedDecodingContainer<DynamicKey>, _ key: String, as: T.Type) throws -> [T] {
    let raw: [JSONValue] = try c.need(key)
    return raw.compactMap { $0.decoded(T.self) }
}
