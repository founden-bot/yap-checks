// Reads one window's desktop behavior. Test machine only.
#import <AppKit/AppKit.h>
#include <node_api.h>
static napi_value Read(napi_env env, napi_callback_info info) {
  size_t n = 1; napi_value a[1]; napi_get_cb_info(env, info, &n, a, nullptr, nullptr);
  void *d; size_t len; napi_get_buffer_info(env, a[0], &d, &len);
  NSView *view = (__bridge NSView *)*(void **)d; NSWindow *w = view.window;
  NSString *s = [NSString stringWithFormat:@"behavior=0x%lx level=%ld style=0x%lx visible=%d active=%d class=%@ parent=%d", (unsigned long)w.collectionBehavior, (long)w.level, (unsigned long)w.styleMask, w.visible, w.onActiveSpace, w.className, w.parentWindow != nil];
  napi_value r; napi_create_string_utf8(env, s.UTF8String, NAPI_AUTO_LENGTH, &r); return r;
}
static napi_value Rejoin(napi_env env, napi_callback_info info) {
  size_t n = 1; napi_value a[1]; napi_get_cb_info(env, info, &n, a, nullptr, nullptr);
  void *d; size_t len; napi_get_buffer_info(env, a[0], &d, &len);
  NSWindow *w = ((__bridge NSView *)*(void **)d).window; const NSWindowCollectionBehavior b = w.collectionBehavior;
  w.collectionBehavior = NSWindowCollectionBehaviorManaged; w.collectionBehavior = b; return nullptr;
}
static napi_value Init(napi_env env, napi_value exports) { napi_value f; napi_create_function(env, "read", NAPI_AUTO_LENGTH, Read, nullptr, &f); napi_set_named_property(env, exports, "read", f); napi_create_function(env, "rejoin", NAPI_AUTO_LENGTH, Rejoin, nullptr, &f); napi_set_named_property(env, exports, "rejoin", f); return exports; }
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
