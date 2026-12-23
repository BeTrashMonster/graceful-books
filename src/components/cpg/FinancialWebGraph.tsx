/**
 * Financial Web Graph Component
 *
 * Force-directed graph visualization showing where CPG money flows.
 * Categories are nodes sized by spending, connected by product recipes.
 */

import { useEffect, useRef, useState } from 'react';
import * as d3 from 'd3';
import type { BaseGraphNode, GraphConnection } from '../../services/cpg/financialWebData.service';
import type { FeatureName } from '../../services/userFeaturePreferences.service';
import styles from './FinancialWebGraph.module.css';

interface FinancialWebGraphProps {
  nodes: BaseGraphNode[];
  connections: GraphConnection[];
  onNodeClick: (nodeId: string, nodeType: string, groupedCategoryIds?: string[]) => void;
  onConnectionClick?: (sourceId: string, targetId: string, productIds: string[]) => void;
  onActivateFeature?: (featureName: FeatureName) => void;
  userFeaturePrefs?: Record<FeatureName, boolean>;
  width?: number;
  height?: number;
}

type D3Node = (BaseGraphNode & d3.SimulationNodeDatum);

interface D3Link extends d3.SimulationLinkDatum<D3Node> {
  source: D3Node | string;
  target: D3Node | string;
  productCount: number;
  products: Array<{ id: string; name: string }>;
}

export function FinancialWebGraph({
  nodes,
  connections,
  onNodeClick,
  onConnectionClick,
  onActivateFeature,
  userFeaturePrefs,
  width = 1200,
  height = 700,
}: FinancialWebGraphProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const hideButtonTimerRef = useRef<NodeJS.Timeout | null>(null);

  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    x: number;
    y: number;
    content: string;
    isLine?: boolean;
  }>({ visible: false, x: 0, y: 0, content: '' });

  const [activateButton, setActivateButton] = useState<{
    visible: boolean;
    x: number;
    y: number;
    featureName: FeatureName;
  } | null>(null);

  useEffect(() => {
    if (!svgRef.current || nodes.length === 0) return;

    // Clear previous
    d3.select(svgRef.current).selectAll('*').remove();

    const svg = d3.select(svgRef.current);
    const g = svg.append('g');

    // Create zoom behavior
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.5, 3])
      .on('zoom', (event) => {
        g.attr('transform', event.transform);
      });

    svg.call(zoom);

    // Convert nodes and links to D3 format
    const d3Nodes: D3Node[] = nodes.map(n => ({ ...n }));
    const d3Links: D3Link[] = connections.map(c => ({
      source: c.source,
      target: c.target,
      productCount: c.productCount,
      products: c.products,
    }));

    // Calculate node sizes based on spending
    const maxSpending = d3.max(d3Nodes, d => parseFloat(d.totalSpent)) || 1;
    const nodeScale = d3.scaleSqrt()
      .domain([0, maxSpending])
      .range([20, 80]); // Min and max radius

    // Create force simulation with stronger repulsion to spread nodes apart
    const simulation = d3.forceSimulation(d3Nodes)
      .force('link', d3.forceLink<D3Node, D3Link>(d3Links)
        .id(d => d.id)
        .distance(250) // Increased from 200
        .strength(0.3)) // Reduced from 0.5 for looser connections
      .force('charge', d3.forceManyBody().strength(-1500)) // Increased repulsion from -800
      .force('center', d3.forceCenter(width / 2, height / 2))
      .force('collision', d3.forceCollide<D3Node>().radius(d => nodeScale(parseFloat(d.totalSpent)) + 40)) // Increased spacing from 20
      // Keep all nodes within viewport bounds with stronger pull
      .force('x', d3.forceX(width / 2).strength(0.1))
      .force('y', d3.forceY(height / 2).strength(0.1));

    // Draw links with more dramatic weight differences
    const link = g.append('g')
      .selectAll('line')
      .data(d3Links)
      .join('line')
      .attr('class', styles.link ?? '')
      .attr('stroke-width', d => Math.max(2, Math.sqrt(d.productCount) * 5)) // Increased multiplier to 5, min width 2
      .style('cursor', onConnectionClick ? 'pointer' : 'default')
      .on('mouseover', function(event, d) {
        // Highlight line
        d3.select(this).attr('class', `${styles.link} ${styles.linkHover}`);

        // Show tooltip with products
        const productList = d.products.map(p => p.name).join(', ');
        setTooltip({
          visible: true,
          x: event.pageX,
          y: event.pageY - 10,
          content: `${d.productCount} product${d.productCount > 1 ? 's' : ''}:\n${productList}`,
          isLine: true,
        });
      })
      .on('mouseout', function() {
        d3.select(this).attr('class', styles.link ?? '');
        setTooltip(prev => ({ ...prev, visible: false }));
      })
      .on('click', function(event, d) {
        if (onConnectionClick) {
          event.stopPropagation();
          const sourceId = typeof d.source === 'string' ? d.source : d.source.id;
          const targetId = typeof d.target === 'string' ? d.target : d.target.id;
          const productIds = d.products.map(p => p.id);
          onConnectionClick(sourceId, targetId, productIds);
        }
      });

    // Draw node groups (circle + text)
    const node = g.append('g')
      .selectAll('g')
      .data(d3Nodes)
      .join('g')
      .attr('class', styles.nodeGroup ?? '')
      // d3 drag typing requires explicit cast for complex generics
      .call(d3.drag<SVGGElement, D3Node>()
        .on('start', dragstarted)
        .on('drag', dragged)
        .on('end', dragended) as unknown as (selection: d3.Selection<SVGGElement | d3.BaseType, D3Node, SVGGElement, unknown>) => void);

    // Node circles
    node.append('circle')
      .attr('class', d => d.isActive ? (styles.nodeActive ?? '') : (styles.nodeInactive ?? ''))
      .attr('r', d => nodeScale(parseFloat(d.totalSpent)))
      .attr('data-type', d => d.type)
      .on('click', (event, d) => {
        event.stopPropagation();
        // Pass grouped category IDs for "Other Materials" node
        // groupedCategories only exists on CategoryNode type
        const groupedIds = 'groupedCategories' in d && d.groupedCategories
          ? d.groupedCategories.map((c: { id: string }) => c.id)
          : undefined;
        onNodeClick(d.id, d.type, groupedIds);
      })
      .on('mouseover', function(event, d) {
        // Cancel any pending hide timer
        if (hideButtonTimerRef.current) {
          clearTimeout(hideButtonTimerRef.current);
          hideButtonTimerRef.current = null;
        }

        // Grow node slightly
        d3.select(this).transition().duration(200).attr('r', nodeScale(parseFloat(d.totalSpent)) * 1.1);

        // Check if this is an inactive operational node
        const operationalTypes = ['events', 'distribution', 'promo'];
        const isOperationalNode = operationalTypes.includes(d.type);

        if (isOperationalNode && !d.isActive && onActivateFeature && userFeaturePrefs) {
          // Map node type to feature name
          const featureName: FeatureName = d.type === 'promo' ? 'promos' : d.type as FeatureName;

          // Check if feature is actually inactive
          if (!userFeaturePrefs[featureName]) {
            // Show activate button - use getBoundingClientRect on the actual circle element
            // to get the correct screen position accounting for all transforms (zoom, pan, CSS)
            const circleElement = this as SVGCircleElement;
            const circleRect = circleElement.getBoundingClientRect();
            const centerX = circleRect.left + circleRect.width / 2;
            const centerY = circleRect.top + circleRect.height / 2;

            setActivateButton({
              visible: true,
              x: centerX,
              y: centerY,
              featureName,
            });
            return; // Don't show tooltip when showing activate button
          }
        }

        // Show tooltip with detailed breakdown for events and promos
        let tooltipContent: string;
        if (d.type === 'category') {
          // Special handling for "Other Materials" node
          if (d.id === '_other' && d.groupedCategories && d.groupedCategories.length > 0) {
            const breakdown = d.groupedCategories
              .sort((a, b) => parseFloat(b.totalSpent) - parseFloat(a.totalSpent))
              .slice(0, 8) // Show top 8 categories
              .map(cat => `  • ${cat.name}: $${parseFloat(cat.totalSpent).toLocaleString()}`)
              .join('\n');
            const moreCount = d.groupedCategories.length > 8 ? d.groupedCategories.length - 8 : 0;
            const moreText = moreCount > 0 ? `\n  ...and ${moreCount} more` : '';
            tooltipContent = `${d.name} (${d.groupedCategories.length} categories)\n$${parseFloat(d.totalSpent).toLocaleString()} total\n\nIncludes:\n${breakdown}${moreText}\n\nClick to view all`;
          } else {
            tooltipContent = `${d.name}\n$${parseFloat(d.totalSpent).toLocaleString()} spent\n${d.invoiceCount} invoices`;
          }
        } else if (d.type === 'events' && d.details) {
          const eventCosts = parseFloat(d.details.eventCosts || '0');
          const travelingCosts = parseFloat(d.details.travelingCosts || '0');
          const paidLabor = parseFloat(d.details.paidLabor || '0');
          const sweatEquity = parseFloat(d.details.sweatEquity || '0');
          tooltipContent = `💡 Counted from event start date\n\n` +
            `${d.name} (Total: $${parseFloat(d.totalSpent).toLocaleString()})\n` +
            `Event Costs: $${eventCosts.toLocaleString()}\n` +
            `Traveling: $${travelingCosts.toLocaleString()}\n` +
            `Paid Labor: $${paidLabor.toLocaleString()}\n` +
            `Sweat Equity: $${sweatEquity.toLocaleString()} (not included)`;
        } else if (d.type === 'promo' && d.details) {
          const actualPayback = parseFloat(d.details.actualPayback || '0');
          const paidLabor = parseFloat(d.details.paidLabor || '0');
          const sweatEquity = parseFloat(d.details.sweatEquity || '0');
          tooltipContent = `💡 Counted when marked 'Complete' and after promo end date\n\n` +
            `${d.name} (Total: $${parseFloat(d.totalSpent).toLocaleString()})\n` +
            `Actual Payback: $${actualPayback.toLocaleString()}\n` +
            `Paid Labor: $${paidLabor.toLocaleString()}\n` +
            `Sweat Equity: $${sweatEquity.toLocaleString()} (not included)`;
        } else {
          tooltipContent = `${d.name}\n$${parseFloat(d.totalSpent).toLocaleString()} total`;
        }

        setTooltip({
          visible: true,
          x: event.pageX,
          y: event.pageY - 10,
          content: tooltipContent,
        });
      })
      .on('mouseout', function(_event, d) {
        d3.select(this).transition().duration(200).attr('r', nodeScale(parseFloat(d.totalSpent)));
        setTooltip(prev => ({ ...prev, visible: false }));

        // Delay hiding the button so user can move mouse to it
        hideButtonTimerRef.current = setTimeout(() => {
          setActivateButton(null);
        }, 200); // 200ms delay
      });

    // Node labels
    node.append('text')
      .attr('class', styles.nodeLabel ?? '')
      .attr('text-anchor', 'middle')
      .attr('dy', d => nodeScale(parseFloat(d.totalSpent)) + 20)
      .text(d => d.name)
      .style('pointer-events', 'none');

    // Removed emoji icons for operational nodes per user request

    // Dollar amount labels (only for active nodes with spending)
    // Font size proportional to node size for better readability
    node.filter(d => d.isActive && parseFloat(d.totalSpent) > 0)
      .append('text')
      .attr('class', styles.nodeAmount ?? '')
      .attr('text-anchor', 'middle')
      .attr('dy', '-0.5em') // Back to centered position
      .text(d => `$${parseFloat(d.totalSpent).toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0
      })}`)
      .style('pointer-events', 'none')
      .style('font-size', d => {
        // Font size proportional to node size (12px to 20px)
        const spending = parseFloat(d.totalSpent);
        const fontScale = d3.scaleLinear()
          .domain([0, maxSpending])
          .range([12, 20]);
        return `${fontScale(spending)}px`;
      });

    // Update positions on simulation tick with boundary constraints
    simulation.on('tick', () => {
      // Constrain nodes to viewport bounds
      d3Nodes.forEach(d => {
        const radius = nodeScale(parseFloat(d.totalSpent)) + 40;
        d.x = Math.max(radius, Math.min(width - radius, d.x || width / 2));
        d.y = Math.max(radius, Math.min(height - radius, d.y || height / 2));
      });

      link
        .attr('x1', d => (d.source as D3Node).x!)
        .attr('y1', d => (d.source as D3Node).y!)
        .attr('x2', d => (d.target as D3Node).x!)
        .attr('y2', d => (d.target as D3Node).y!);

      node.attr('transform', d => `translate(${d.x},${d.y})`);
    });

    // Drag functions
    function dragstarted(event: d3.D3DragEvent<SVGGElement, D3Node, unknown>, d: D3Node) {
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    }

    function dragged(event: d3.D3DragEvent<SVGGElement, D3Node, unknown>, d: D3Node) {
      d.fx = event.x;
      d.fy = event.y;
    }

    function dragended(event: d3.D3DragEvent<SVGGElement, D3Node, unknown>, d: D3Node) {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    }

    // Cleanup
    return () => {
      simulation.stop();
      if (hideButtonTimerRef.current) {
        clearTimeout(hideButtonTimerRef.current);
      }
    };
  }, [nodes, connections, onNodeClick, onConnectionClick, onActivateFeature, userFeaturePrefs, width, height]);

  const handleActivateClick = () => {
    if (activateButton && onActivateFeature) {
      onActivateFeature(activateButton.featureName);
      setActivateButton(null);
    }
  };

  return (
    <div className={styles.container}>
      <svg
        ref={svgRef}
        width={width}
        height={height}
        className={styles.svg}
      />
      {tooltip.visible && (
        <div
          className={tooltip.isLine ? styles.tooltipLine : styles.tooltip}
          style={{
            left: tooltip.x,
            top: tooltip.y,
          }}
        >
          {tooltip.content.split('\n').map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      )}
      {activateButton && (
        <button
          className={styles.activateButton}
          style={{
            left: activateButton.x,
            top: activateButton.y,
            transform: 'translate(-50%, -50%)',
          }}
          onClick={handleActivateClick}
          onMouseEnter={() => {
            // Cancel hide timer when hovering over button
            if (hideButtonTimerRef.current) {
              clearTimeout(hideButtonTimerRef.current);
              hideButtonTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            // Hide button when mouse leaves
            setActivateButton(null);
          }}
        >
          Activate
        </button>
      )}
    </div>
  );
}
