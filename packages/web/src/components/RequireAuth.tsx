import { useEffect, useState } from 'react';
import { Button, Form, Input, message, Card, Typography } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { Outlet } from 'react-router-dom';
import { getAdminKey, setAdminKey, getCaptcha, login } from '../api';

export default function RequireAuth() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
  }, []);

  if (!ready) return null;

  if (!getAdminKey()) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#f0f2f5',
        }}
      >
        <Card style={{ width: 380 }}>
          <div style={{ textAlign: 'center', marginBottom: 16 }}>
            <UserOutlined style={{ fontSize: 40, color: '#1677ff' }} />
          </div>
          <Typography.Title level={4} style={{ textAlign: 'center' }}>
            LLM Router 管理后台
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ textAlign: 'center' }}>
            用户名 / 密码登录（含图形验证码）
          </Typography.Paragraph>
          <LoginForm />
        </Card>
      </div>
    );
  }

  return <Outlet />;
}

function LoginForm() {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [cap, setCap] = useState<{ id: string; svg: string } | null>(null);

  const loadCaptcha = async () => {
    try {
      const c = await getCaptcha();
      setCap(c);
    } catch {
      message.error('验证码加载失败');
    }
  };

  useEffect(() => {
    loadCaptcha();
  }, []);

  const onFinish = async (v: { username: string; password: string; captcha: string }) => {
    if (!cap) {
      message.error('请先获取验证码');
      return;
    }
    setSaving(true);
    try {
      const r = await login({
        username: v.username,
        password: v.password,
        captchaId: cap.id,
        captcha: v.captcha,
      });
      setAdminKey(r.token);
      message.success('登录成功');
      window.location.reload();
    } catch (e: any) {
      message.error(e?.response?.data?.error?.message || '登录失败');
      loadCaptcha();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false}>
      <Form.Item name="username" label="用户名" rules={[{ required: true, message: '请输入用户名' }]}>
        <Input prefix={<UserOutlined />} placeholder="username" autoComplete="username" />
      </Form.Item>
      <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
        <Input.Password prefix={<LockOutlined />} placeholder="password" autoComplete="current-password" />
      </Form.Item>
      <Form.Item label="验证码" required>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Form.Item name="captcha" noStyle rules={[{ required: true, message: '请输入验证码' }]}>
            <Input placeholder="右侧字符" style={{ width: 160 }} />
          </Form.Item>
          <div
            onClick={loadCaptcha}
            title="点击刷新"
            style={{
              cursor: 'pointer',
              border: '1px solid #ddd',
              borderRadius: 4,
              overflow: 'hidden',
              width: 150,
              height: 50,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flex: '0 0 auto',
              background: '#f2f2f2',
            }}
            dangerouslySetInnerHTML={{ __html: cap?.svg ?? '' }}
          />
        </div>
      </Form.Item>
      <Button type="primary" htmlType="submit" block loading={saving}>
        登录
      </Button>
    </Form>
  );
}
