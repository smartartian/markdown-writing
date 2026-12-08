// WKWebView → PDF（不开打印面板，直接落到指定路径）。
//
// 为什么不用 wry 的 print：它等价于点「打印…」菜单，一定会弹系统面板，用户选
// 「存储为 PDF」后文件由系统写，应用拿不到字节，也就没法修 ToUnicode。
// 这里自己组 NSPrintOperation，把 job disposition 设成 save，路径塞进
// jobSavingURL，面板关掉，打印完由 AppKit 直接写到那个路径。
//
// 用模态版 runOperationModalForWindow 而不是同步 runOperation：WKWebView 的
// 排版在 WebContent 进程里，主线程必须继续跑 run loop 才能收 IPC，同步打印会卡死。
// 因此本函数立刻返回，完成情况通过 done 回调通知调用方。

#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <Foundation/Foundation.h>

typedef void (*pm_pdf_done_cb)(int success);

static pm_pdf_done_cb g_pm_done_cb = NULL;

@interface PMPrintDelegate : NSObject
@end

@implementation PMPrintDelegate
- (void)printOperationDidRun:(NSPrintOperation *)operation
                     success:(BOOL)success
                 contextInfo:(void *)contextInfo {
    (void)operation;
    (void)contextInfo;
    pm_pdf_done_cb cb = g_pm_done_cb;
    g_pm_done_cb = NULL;
    if (cb) {
        cb(success ? 1 : 0);
    }
}
@end

/// 返回值：0 已开始打印（结果看回调）；2 参数不对；3 窗口还没就绪；
/// 4 组不出打印操作；5 上一次导出还没结束。
int pm_print_webview_to_pdf(void *wkwebview, const char *utf8_path, pm_pdf_done_cb done) {
    if (!wkwebview || !utf8_path || !done) {
        return 2;
    }
    if (g_pm_done_cb) {
        return 5;
    }

    WKWebView *web = (__bridge WKWebView *)wkwebview;
    NSWindow *window = web.window;
    if (!window) {
        return 3;
    }

    NSString *path = [NSString stringWithUTF8String:utf8_path];
    // 目标文件已存在时 AppKit 会静默失败，先删掉。
    [[NSFileManager defaultManager] removeItemAtPath:path error:NULL];

    NSPrintInfo *info = [[[NSPrintInfo sharedPrintInfo] copy] autorelease];
    [info setJobDisposition:NSPrintSaveJob];
    // 落盘路径走打印属性字典：NSPrintInfo 没有 setJobSavingURL，
    // 只有 NSPrintJobSavingURL 这个属性键。
    [[info dictionary] setObject:[NSURL fileURLWithPath:path]
                          forKey:NSPrintJobSavingURL];

    NSPrintOperation *operation = [web printOperationWithPrintInfo:info];
    if (!operation) {
        return 4;
    }
    [operation setShowsPrintPanel:NO];
    [operation setShowsProgressPanel:NO];

    static PMPrintDelegate *delegate = nil;
    if (!delegate) {
        delegate = [[PMPrintDelegate alloc] init];
    }

    g_pm_done_cb = done;
    [operation runOperationModalForWindow:window
                                 delegate:delegate
                           didRunSelector:@selector(printOperationDidRun:success:contextInfo:)
                              contextInfo:NULL];
    return 0;
}