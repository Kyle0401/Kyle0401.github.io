# 讲义高亮同步部署

高亮由 GitHub 登录和 Supabase 数据库同步。GitHub Pages 提供讲义和附件，数据库只存所选原文、位置和归属账号。授权依据是 GitHub 账号 `Kyle0401` 的固定数字 ID `126686575`。在 GitHub 中改用户名时，这个 ID 保持不变。

## 配置

1. 在 Supabase 创建专用于讲义的项目。在 SQL Editor 运行 [数据库迁移](./migrations/20261130000000_create_study_highlights.sql)。保留默认的 `public` Data API schema。权限函数所在的 `study_highlight_private` schema 留在 Data API 的 Exposed schemas 列表之外。
2. 在 GitHub **Settings → Developer settings → OAuth Apps** 创建 OAuth App。Homepage URL 填 `https://kyle0401.github.io/learning/software-testing/`，Authorization callback URL 填 Supabase GitHub provider 页面显示的 `https://<project-ref>.supabase.co/auth/v1/callback`。在 Supabase **Authentication → Sign In / Providers** 启用 GitHub，填入该 OAuth App 的 Client ID 和 Client Secret。把 OAuth Secret 留在 Supabase 控制台。关闭其他登录方式、匿名登录和手动账号关联。
3. 在讲义旁的 [highlight-config.js](../highlight-config.js) 中填项目 URL 和 publishable key。可公开键以 `sb_publishable_` 开头。OAuth Client Secret、Supabase secret/service-role key 和数据库密码均留在服务的配置界面。
4. 在 **Authentication → URL Configuration** 将 Site URL 和允许的 Redirect URL 均设为 `https://kyle0401.github.io/learning/software-testing/`。临时添加 `http://127.0.0.1:8769/learning/software-testing/`，从仓库根目录在本机启动静态服务器并预览，例如运行 `python -m http.server 8769 --bind 127.0.0.1`。首次授权期间保留 Allow new users to sign up，使用 `Kyle0401` 完成一次 GitHub 登录。见下方查询。
5. 确认数据库已有该 GitHub 身份后，关闭 **Allow new users to sign up**，清除临时 localhost 回调地址。检查 **Authentication → Users** 中的账号，核对首次配置期间创建的用户。独立项目中只需要 `Kyle0401` 对应的用户。
6. 随网页文件发布至 GitHub Pages，再通过线上地址完成部署验收。

用以下查询确认 OAuth 授权已经为正确的账号建立身份。预期返回一行。

```sql
select user_id, provider_id
from auth.identities
where provider = 'github' and provider_id = '126686575';
```

参考 [Supabase GitHub 登录](https://supabase.com/docs/guides/auth/social-sign-in/auth-github)、[重定向 URL](https://supabase.com/docs/guides/auth/redirect-urls) 和 [API keys](https://supabase.com/docs/guides/getting-started/api-keys)。

## 数据和重试

页面使用 `public.study_highlights` 的读取、插入和按 ID 删除操作。每次添加在浏览器生成一个 UUID。重试沿用该 UUID，并通过 `ON CONFLICT (id) DO NOTHING` 处理第一次已经写入的情况。使用 PostgREST/Supabase JS 的 `onConflict: 'id', ignoreDuplicates: true` 发送请求。省略 `user_id` 和 `created_at`，数据库填充归属账号和时间。同一条记录重复删除保持删除结果。行级安全规则同时检查已认证的 GitHub 身份和行的归属账号。

## 发布验收

1. 用 `Kyle0401` 登录，标记横跨普通文本和加粗文字的一行，再刷新页面。在另一台设备登录，在 20 秒内确认新增和删除传播。
2. 退出账号，确认讲义、录音和图片仍可查看，高亮消失。未登录时直接查询 Data API 的表，预期返回权限错误。
3. 用另一个 GitHub 账号尝试登录，预期注册关闭时拒绝创建用户。用一个已存在的非所有者测试会话查询表，预期读取结果为空、插入返回行级安全错误、按所有者已知 ID 删除影响零行。最后用所有者会话确认记录仍在。
4. 模拟网络断开后添加或删除，再恢复网络并重试，确认重复请求不会产生另一条记录。修改讲义文本进行定位测试，确认发生歧义的选区在列表里显示「原文位置已变化」。

可在 SQL Editor 用以下事务核对基础权限。请在所有者已有一条高亮后执行。预期第一项为 `false`，后两项均为 `0`。

```sql
begin;
set local role anon;
select has_table_privilege(current_user, 'public.study_highlights', 'select') as can_read;
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000000', true);
set local role authenticated;
select count(*) as visible_to_non_owner from public.study_highlights;
with deleted as (delete from public.study_highlights returning id)
select count(*) as deleted_by_non_owner from deleted;
rollback;
```
