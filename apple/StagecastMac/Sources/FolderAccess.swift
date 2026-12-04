import Foundation

/// Remembers the library folder across launches with a security-scoped bookmark, as the App Sandbox needs.
/// The bookmark is never deleted automatically: a Drive folder that has not started yet, or a drive that is
/// not plugged in, must still be found next time.
enum FolderAccess {
    static let key = "libraryBookmark"
    static let pathKey = "libraryPath"

    enum Restored: Equatable {
        /// Nothing was ever chosen.
        case none
        /// The folder, with access started.
        case ready(URL)
        /// Chosen before, but not there now (the path is for the message).
        case unavailable(path: String)
    }

    static func remember(_ url: URL, defaults: UserDefaults = .standard) throws {
        defaults.set(try url.bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil), forKey: key)
        defaults.set(url.path, forKey: pathKey)
    }

    static func restore(defaults: UserDefaults = .standard) -> Restored {
        guard let data = defaults.data(forKey: key) else { return .none }
        let lastPath = defaults.string(forKey: pathKey) ?? ""
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: .withSecurityScope, relativeTo: nil, bookmarkDataIsStale: &stale) else {
            return .unavailable(path: lastPath)
        }
        _ = url.startAccessingSecurityScopedResource()          // before anything looks at the path
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else {
            return .unavailable(path: url.path)
        }
        if stale, let fresh = try? url.bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil) {
            defaults.set(fresh, forKey: key)
        }
        return .ready(url)
    }

    /// Makes an empty folder called `named` (path separators and colons become "-") inside `parent`.
    static func createNew(in parent: URL, named: String) throws -> URL {
        let clean = named.map { "/\\:".contains($0) ? "-" : $0 }.map(String.init).joined().trimmingCharacters(in: .whitespacesAndNewlines)
        let url = parent.appendingPathComponent(clean.isEmpty ? "Stagecast Library" : clean)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
}
