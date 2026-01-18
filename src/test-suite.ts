import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import chalk from 'chalk';

interface TestCase {
  name: string;
  tool: string;
  params: any;
  validate?: (result: any) => boolean;
  description?: string;
}

interface TestScenario {
  name: string;
  description: string;
  tests: TestCase[];
}

export class MCPTestSuite {
  private scenarios: TestScenario[] = [
    {
      name: 'Client Search and Details',
      description: 'Test client search and information retrieval',
      tests: [
        {
          name: 'Search by email',
          tool: 'uisp_search_clients',
          params: { search: 'john@example.com' },
          validate: (result) => result.success && Array.isArray(result.clients),
        },
        {
          name: 'Get client details',
          tool: 'uisp_get_client',
          params: { clientId: '123' },
          validate: (result) => result.success && result.client,
        },
        {
          name: 'Get client balance',
          tool: 'uisp_get_client_balance',
          params: { clientId: '123' },
          validate: (result) => result.success && typeof result.balance === 'object',
        },
      ],
    },
    {
      name: 'Payment Processing',
      description: 'Test payment creation and retrieval',
      tests: [
        {
          name: 'Get payment methods',
          tool: 'uisp_get_payment_methods',
          params: {},
          validate: (result) => result.success && Array.isArray(result.methods),
        },
        {
          name: 'Create cash payment',
          tool: 'uisp_create_payment',
          params: { 
            clientId: '123', 
            amount: 1500, 
            method: 'cash',
            note: 'Test payment',
          },
          validate: (result) => result.success && result.payment,
        },
        {
          name: 'Get payment history',
          tool: 'uisp_get_payments',
          params: { clientId: '123', limit: 10 },
          validate: (result) => result.success && Array.isArray(result.payments),
        },
      ],
    },
    {
      name: 'Service Management',
      description: 'Test service operations',
      tests: [
        {
          name: 'Get service plans',
          tool: 'uisp_get_service_plans',
          params: { active: true },
          validate: (result) => result.success && Array.isArray(result.plans),
        },
        {
          name: 'Get client services',
          tool: 'uisp_get_client_services',
          params: { clientId: '123' },
          validate: (result) => result.success && Array.isArray(result.services),
        },
        {
          name: 'Get service details',
          tool: 'uisp_get_client_service_details',
          params: { serviceId: '789' },
          validate: (result) => result.success && result.service,
        },
      ],
    },
    {
      name: 'Network Device Monitoring',
      description: 'Test NMS device monitoring capabilities',
      tests: [
        {
          name: 'List all devices',
          tool: 'uisp_get_devices',
          params: { status: 'active' },
          validate: (result) => result.success && Array.isArray(result.devices),
        },
        {
          name: 'Get device status',
          tool: 'uisp_get_device_status',
          params: { deviceId: 'dev123' },
          validate: (result) => result.success && result.status,
        },
        {
          name: 'Get device interfaces',
          tool: 'uisp_get_device_interfaces',
          params: { deviceId: 'dev123' },
          validate: (result) => result.success && Array.isArray(result.interfaces),
        },
      ],
    },
    {
      name: 'Network Diagnostics',
      description: 'Test network diagnostic tools',
      tests: [
        {
          name: 'Run speed test',
          tool: 'uisp_run_speed_test',
          params: { deviceId: 'dev123', duration: 10 },
          validate: (result) => result.success && result.speedTest,
        },
        {
          name: 'Get DHCP leases',
          tool: 'uisp_get_dhcp_leases',
          params: { deviceId: 'dev123' },
          validate: (result) => result.success && Array.isArray(result.leases),
        },
        {
          name: 'Get outage history',
          tool: 'uisp_get_outages',
          params: { limit: 10 },
          validate: (result) => result.success && Array.isArray(result.outages),
        },
      ],
    },
    {
      name: 'Wireless Management',
      description: 'Test wireless network management',
      tests: [
        {
          name: 'Get wireless stations',
          tool: 'uisp_get_wireless_stations',
          params: { deviceId: 'dev123' },
          validate: (result) => result.success && Array.isArray(result.stations),
        },
        {
          name: 'Check signal strength',
          tool: 'uisp_get_signal_strength',
          params: { deviceId: 'dev123' },
          validate: (result) => result.success && Array.isArray(result.signals),
        },
        {
          name: 'Analyze airMAX capacity',
          tool: 'uisp_get_airmax_capacity',
          params: { deviceId: 'dev123' },
          validate: (result) => result.success && result.capacity,
        },
      ],
    },
  ];

  async runAllTests(client: Client): Promise<void> {
    console.log(chalk.blue('\n🧪 Running MCP UISP Test Suite\n'));

    let totalTests = 0;
    let passedTests = 0;
    let failedTests = 0;

    for (const scenario of this.scenarios) {
      console.log(chalk.yellow(`\n📁 ${scenario.name}`));
      console.log(chalk.gray(`   ${scenario.description}\n`));

      for (const test of scenario.tests) {
        totalTests++;
        const result = await this.runTest(client, test);
        
        if (result.success) {
          passedTests++;
          console.log(chalk.green(`   ✓ ${test.name}`));
        } else {
          failedTests++;
          console.log(chalk.red(`   ✗ ${test.name}`));
          console.log(chalk.red(`     Error: ${result.error}`));
        }
      }
    }

    // Summary
    console.log(chalk.blue('\n📊 Test Summary\n'));
    console.log(`Total Tests: ${totalTests}`);
    console.log(chalk.green(`Passed: ${passedTests}`));
    console.log(chalk.red(`Failed: ${failedTests}`));
    console.log(`Success Rate: ${((passedTests / totalTests) * 100).toFixed(1)}%`);
  }

  async runScenario(client: Client, scenarioName: string): Promise<void> {
    const scenario = this.scenarios.find(s => s.name === scenarioName);
    if (!scenario) {
      console.log(chalk.red(`Scenario '${scenarioName}' not found`));
      return;
    }

    console.log(chalk.yellow(`\n📁 ${scenario.name}`));
    console.log(chalk.gray(`   ${scenario.description}\n`));

    let passed = 0;
    let failed = 0;

    for (const test of scenario.tests) {
      const result = await this.runTest(client, test);
      
      if (result.success) {
        passed++;
        console.log(chalk.green(`   ✓ ${test.name}`));
      } else {
        failed++;
        console.log(chalk.red(`   ✗ ${test.name}`));
        console.log(chalk.red(`     Error: ${result.error}`));
      }
    }

    console.log(chalk.blue(`\nScenario Results: ${passed} passed, ${failed} failed`));
  }

  private async runTest(client: Client, test: TestCase): Promise<{ success: boolean; error?: string }> {
    try {
      const response = await client.callTool({
        name: test.tool,
        arguments: test.params,
      });

      const result = JSON.parse(response.content[0].text);

      // Custom validation if provided
      if (test.validate) {
        if (!test.validate(result)) {
          return { success: false, error: 'Custom validation failed' };
        }
      } else {
        // Default validation: check for success flag
        if (result.success === false) {
          return { success: false, error: result.error?.message || 'Unknown error' };
        }
      }

      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }

  getScenarios(): TestScenario[] {
    return this.scenarios;
  }
}