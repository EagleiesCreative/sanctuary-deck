import Foundation

// Which service is shown and in what order (src/operator/services.ts).

/// Services in list order: dated ones by date, then undated ones by name.
public func sortedServices(_ list: [Service]) -> [Service] {
    func date(_ s: Service) -> String? { s.date.flatMap { $0.isEmpty ? nil : $0 } }
    return list.sorted { a, b in
        if let da = date(a), let db = date(b), da != db { return da < db }
        if (date(a) != nil) != (date(b) != nil) { return date(a) != nil }
        return a.name.localizedCompare(b.name) == .orderedAscending
    }
}

/// The nearest service from `today` (a "yyyy-MM-dd" day) on, else the last dated one, else the first.
public func defaultService(_ list: [Service], today: String) -> Service? {
    let sorted = sortedServices(list)
    func dated(_ s: Service) -> String? { s.date.flatMap { $0.isEmpty ? nil : $0 } }
    return sorted.first { dated($0).map { $0 >= today } ?? false }
        ?? sorted.reversed().first { dated($0) != nil }
        ?? sorted.first
}

/// A day as "yyyy-MM-dd" in `calendar`'s time zone.
public func isoDay(_ date: Date, calendar: Calendar = .current) -> String {
    let c = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
}

/// Today if it is a Sunday, else the coming Sunday.
public func nextSunday(from date: Date, calendar: Calendar = .current) -> String {
    let weekday = calendar.component(.weekday, from: date)   // Sunday is 1
    let ahead = (7 - (weekday - 1)) % 7
    return isoDay(calendar.date(byAdding: .day, value: ahead, to: date) ?? date, calendar: calendar)
}
