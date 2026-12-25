# 可选配置

不配也能用。默认只读本机数据，不向任何服务器发请求。下面两种情况才需要：

- 你有自己部署的额度 / 会话统计接口。
- 你想看官方 Claude Code Pro 的剩余额度，并且有代理可用。没有配置代理时 Prism 不会查询，也不会绕开代理直连。

在 `orca-obsidian-prism/orca-obsidian-prism` 目录里复制模板，再按需填写：

```bash
cp local.config.example.json local.config.json      # Windows 命令提示符用 copy
```

`local.config.json` 不会进 Git。改完后重启后台程序：先 `npm run uninstall:skin`，再 `npm run install:skin`，设置会保留。

| 字段 | 环境变量（优先） | 作用 | 默认 |
| :--- | :--- | :--- | :--- |
| `telemetryEndpoint` | `ORCA_PRISM_TELEMETRY_URL` | 自建的额度与会话接口，支持 `?live=0` / `?live=1` | 空，不启用 |
| `cloudHealthUrl` | `ORCA_PRISM_CLOUD_HEALTH_URL` | 自建节点的健康检查地址 | 空，不启用 |
| `cloudLabel` | `ORCA_PRISM_CLOUD_LABEL` | 上面那个节点显示的名字 | `云端遥测` |
| `ccProProxyUrl` | `ORCA_PRISM_CC_PRO_PROXY` | 查询官方额度用的代理，支持 `http://`、`https://`、`socks5h://` | 空，不查询 |
| `cloudHostAliases` | `ORCA_PRISM_CLOUD_HOSTS` | 当作同一台云端主机的名字，数组或逗号分隔 | `[]` |
| `localHostAliases` | `ORCA_PRISM_LOCAL_HOSTS` | 当作本机的名字，数组或逗号分隔 | `[]` |

## 官方额度是怎么查的

Prism 在内存里读取本机的 Claude 登录凭证，经你配置的代理请求 `api.anthropic.com/api/oauth/usage`。凭证和代理地址都不写进日志，也不进入 Orca 的页面。

## 日志和安装提示的语言

跟着面板里选的语言走；选「自动」时看系统语言。只想临时换一次，加环境变量 `PRISM_LANG=zh` 或 `PRISM_LANG=en`。

## 外观设置存在哪

- `config.json`：模板，第一次使用时的默认值。不用改它。
- `user-config.state.json`：你在 Prism 面板里改过的项。不会进 Git。想恢复默认，关掉后台程序后把它移走即可。
