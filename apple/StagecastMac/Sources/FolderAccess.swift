import Foundation

/// Remembers the library folder across launches with a security-scoped bookmark, as the App Sandbox needs.
enum FolderAccess {
    static let key = "libraryBookmark"

    static func remember(_ url: URL, defaults: UserDefaults = .standard) throws {
        defaults.set(try url.bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil), forKey: key)
    }

    /// The remembered folder with access started, or nil (and the bookmark forgotten) when it is gone or unusable.
    static func restore(defaults: UserDefaults = .standard) -> URL? {
        guard let data = defaults.data(forKey: key) else { return nil }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: .withSecurityScope, relativeTo: nil, bookmarkDataIsStale: &stale),
              FileManager.default.fileExists(atPath: url.path) else {
            defaults.removeObject(forKey: key)
            return nil
        }
        _ = url.startAccessingSecurityScopedResource()
        if stale, let fresh = try? url.bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil) {
            defaults.set(fresh, forKey: key)
        }
        return url
    }

    /// Makes an empty folder called `named` (path separators and colons become "-") inside `parent`.
    static func createNew(in parent: URL, named: String) throws -> URL {
        let clean = named.map { "/\\:".contains($0) ? "-" : $0 }.map(String.init).joined().trimmingCharacters(in: .whitespacesAndNewlines)
        let url = parent.appendingPathComponent(clean.isEmpty ? "Stagecast Library" : clean)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
}
