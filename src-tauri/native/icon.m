// 运行期 Dock 图标注入的 macOS 桥接层，与 Go 版 application_icon_darwin.go 行为一致。
#import <Cocoa/Cocoa.h>

int pm_macos_major_version(void) {
  @autoreleasepool {
    NSOperatingSystemVersion version = [[NSProcessInfo processInfo] operatingSystemVersion];
    return (int)version.majorVersion;
  }
}

int pm_set_application_icon(const void *bytes, int length) {
  @autoreleasepool {
    NSData *data = [NSData dataWithBytes:bytes length:(NSUInteger)length];
    NSImage *image = [[NSImage alloc] initWithData:data];
    if (image == nil) {
      return 0;
    }
    NSApplication *application = [NSApplication sharedApplication];
    [application performSelectorOnMainThread:@selector(setApplicationIconImage:)
                                  withObject:image
                               waitUntilDone:YES];
    return 1;
  }
}