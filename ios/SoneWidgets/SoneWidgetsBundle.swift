import SwiftUI
import WidgetKit

@main
struct SoneWidgetsBundle: WidgetBundle {
    var body: some Widget {
        SoneLiveActivityWidget()
        SoneLockScreenWidget()
        if #available(iOS 18.0, *) {
            SoneControlCenterToggle()
            SoneControlCenterPure()
        }
    }
}
