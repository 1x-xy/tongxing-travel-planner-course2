/* 高德 Web 服务 Key 默认值（已清空，严禁在仓库中写入任何密钥）。
   - 本文件只保留值为空字符串的默认值占位，密钥一律通过环境变量 AMAP_KEY
     或应用内「高德设置」由使用者本地填写，参见 .env.example。
   - 优先级：设置里填的 Key > 环境变量 AMAP_KEY > 本文件（空，需自行配置）。
   - 未配置高德 Key 时，应用仅使用 data.js 内置离线样本库，并逐项标注来源与获取时间。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.TX_AMAP_DEFAULT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

return {
  key: ''
};
});
