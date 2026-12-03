import { useState } from 'react';
import { Layout, Menu, Dropdown, Typography, Space, Button, message } from 'antd';
import {
  DashboardOutlined,
  TeamOutlined,
  KeyOutlined,
  AppstoreOutlined,
  CloudServerOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { clearAdminKey } from '../api';

const { Sider, Header, Content } = Layout;

const menuItems = [
  { key: '/dashboard', icon: <DashboardOutlined />, label: '仪表盘' },
  { key: '/users', icon: <TeamOutlined />, label: '用户管理' },
  { key: '/keys', icon: <KeyOutlined />, label: 'API Key' },
  { key: '/models', icon: <AppstoreOutlined />, label: '模型管理' },
  { key: '/backends', icon: <CloudServerOutlined />, label: '后端集群' },
];

export default function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);

  const selected = menuItems.find((m) => location.pathname.startsWith(m.key))?.key ?? '/dashboard';

  const logout = () => {
    clearAdminKey();
    message.success('已退出登录');
    window.location.reload();
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider collapsible collapsed={collapsed} onCollapse={setCollapsed}>
        <div
          style={{
            height: 48,
            margin: 12,
            color: '#fff',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: collapsed ? 14 : 16,
            background: 'rgba(255,255,255,0.08)',
            borderRadius: 8,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          {collapsed ? 'LR' : 'LLM Router'}
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[selected]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
        />
      </Sider>
      <Layout>
        <Header
          style={{
            background: '#fff',
            padding: '0 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid #f0f0f0',
          }}
        >
          <Typography.Text strong>LLM Router 管理后台</Typography.Text>
          <Dropdown
            menu={{
              items: [{ key: 'logout', icon: <LogoutOutlined />, label: '退出登录' }],
              onClick: (e) => {
                if (e.key === 'logout') logout();
              },
            }}
          >
            <Button type="text">
              <Space>管理员</Space>
            </Button>
          </Dropdown>
        </Header>
        <Content style={{ margin: 24 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}