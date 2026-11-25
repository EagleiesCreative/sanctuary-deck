import Foundation

enum Fixtures {
    /// A fresh temp copy of the folder the Windows app laid out.
    static func windowsFolderCopy() throws -> URL {
        let src = Bundle.module.resourceURL!.appendingPathComponent("Fixtures/windows-folder")
        let dst = FileManager.default.temporaryDirectory.appendingPathComponent("stagecast-\(UUID().uuidString)")
        try FileManager.default.copyItem(at: src, to: dst)
        return dst
    }

    static func read(_ rel: String) throws -> String {
        let url = Bundle.module.resourceURL!.appendingPathComponent("Fixtures/windows-folder/\(rel)")
        return try String(contentsOf: url, encoding: .utf8)
    }
}
