"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Check, AlertCircle, Eye, EyeOff } from "lucide-react";

const MASK = "••••••••";

export default function SettingsPage() {
  const [provider, setProvider] = useState<"openai-compatible" | "anthropic-compatible">("openai-compatible");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [passcode, setPasscode] = useState("");
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [hasSavedPasscode, setHasSavedPasscode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [showPasscode, setShowPasscode] = useState(false);

  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then((data) => {
        if (data.config?.llm) {
          const llm = data.config.llm;
          setProvider(llm.provider);
          setBaseUrl(llm.baseUrl || "");
          setModel(llm.model || "");
          setHasSavedKey(!!llm.apiKey);
          // mask from server — don't show it, keep input empty
          setApiKey("");
        }
        if (data.config?.passcode) {
          setHasSavedPasscode(true);
          setPasscode("");
        }
      });
  }, []);

  async function save() {
    setLoading(true);
    try {
      const res = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          llm: { provider, baseUrl, apiKey: apiKey || MASK, model },
          passcode: passcode || (hasSavedPasscode ? MASK : ""),
        }),
      });
      if (res.ok) {
        toast.success("配置已保存");
        // Refresh to confirm
        const reloadRes = await fetch("/api/config");
        const reloadData = await reloadRes.json();
        if (reloadData.config?.llm) {
          setProvider(reloadData.config.llm.provider);
          setBaseUrl(reloadData.config.llm.baseUrl || "");
          setModel(reloadData.config.llm.model || "");
          setHasSavedKey(!!reloadData.config.llm.apiKey);
          setApiKey("");
        }
        if (reloadData.config?.passcode) {
          setHasSavedPasscode(true);
          setPasscode("");
        }
      } else {
        toast.error("保存失败");
      }
    } finally {
      setLoading(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    try {
      const res = await fetch("/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          llm: { provider, baseUrl, apiKey: apiKey || undefined, model },
        }),
      });
      const data = await res.json();
      if (data.ok) {
        toast.success("连接成功", { icon: <Check className="h-4 w-4" /> });
      } else {
        toast.error(data.error || "连接失败，请检查配置", {
          icon: <AlertCircle className="h-4 w-4" />,
          duration: 8000,
        });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "请求失败", {
        icon: <AlertCircle className="h-4 w-4" />,
      });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold">设置</h1>
        <p className="text-muted-foreground">配置 LLM API 和访问控制</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">LLM 配置</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>API 格式</Label>
            <div className="flex gap-2">
              <Button
                type="button"
                variant={provider === "openai-compatible" ? "default" : "outline"}
                onClick={() => setProvider("openai-compatible")}
              >
                OpenAI 格式
              </Button>
              <Button
                type="button"
                variant={provider === "anthropic-compatible" ? "default" : "outline"}
                onClick={() => setProvider("anthropic-compatible")}
              >
                Anthropic 格式
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="baseUrl">API 地址 (Base URL)</Label>
            <Input
              id="baseUrl"
              placeholder="https://api.openai.com/v1"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              支持自定义端点，如 DeepSeek、SiliconFlow、OpenRouter 等
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label htmlFor="apiKey">API Key</Label>
              {hasSavedKey && !apiKey && (
                <Badge variant="secondary" className="text-xs">已保存</Badge>
              )}
            </div>
            <div className="flex gap-2">
              <Input
                id="apiKey"
                type={showKey ? "text" : "password"}
                placeholder={hasSavedKey ? "已保存 · 输入新值覆盖" : "sk-..."}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setShowKey(!showKey)}
                tabIndex={-1}
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="model">模型名称</Label>
            <Input
              id="model"
              placeholder="gpt-4o、claude-sonnet-4-6、deepseek-chat..."
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              自由输入，根据你的服务商填写
            </p>
          </div>

          <div className="flex gap-2">
            <Button onClick={save} disabled={loading}>
              {loading ? "保存中..." : "保存配置"}
            </Button>
            <Button variant="outline" onClick={testConnection} disabled={testing}>
              {testing ? "测试中..." : "测试连接"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">访问控制（可选）</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label htmlFor="passcode">访问密码</Label>
              {hasSavedPasscode && !passcode && (
                <Badge variant="secondary" className="text-xs">已保存</Badge>
              )}
            </div>
            <div className="flex gap-2">
              <Input
                id="passcode"
                type={showPasscode ? "text" : "password"}
                placeholder={hasSavedPasscode ? "已保存 · 输入新值覆盖" : "留空表示不设置"}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setShowPasscode(!showPasscode)}
                tabIndex={-1}
              >
                {showPasscode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              设置后分享给他人时需要输入密码
            </p>
          </div>
          <Button onClick={save} disabled={loading}>
            保存
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
